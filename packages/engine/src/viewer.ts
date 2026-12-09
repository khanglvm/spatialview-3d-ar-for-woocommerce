/**
 * SpatialView 3D & AR lazy viewer module.
 * Loaded on demand by bootstrap.ts when the shopper clicks "View in 3D",
 * "View in Your Room", arrives via ?sv_ar=1, or opts into scroll hydration.
 */

import '@google/model-viewer';
import type * as THREE from 'three';
import {
  buildStatefulArUrl,
  detectArEnvironment,
  parseStatefulArUrl,
  probeWebXrImmersiveAr,
} from './env-detect';
import { ICONS } from './icons';
import { renderQrSvg } from './qr';
import type {
  DimensionUnit,
  HydrateOptions,
  SpatialViewConfig,
  SwatchOption,
} from './types';
import type { SpatialUsdzExporter } from './usdz-exporter';

interface ModelViewerElement extends HTMLElement {
  src: string;
  iosSrc: string;
  alt: string;
  ar: boolean;
  arModes: string;
  arPlacement: string;
  arScale: string;
  cameraControls: boolean;
  cameraOrbit: string;
  cameraTarget: string;
  fieldOfView: string;
  autoRotate: boolean;
  variantName: string | null;
  readonly availableVariants: string[];
  readonly canActivateAR: boolean;
  getDimensions(): { x: number; y: number; z: number };
  activateAR(): Promise<void>;
  resetTurntableRotation?(theta?: number): void;
  jumpCameraToGoal?(): void;
}

const DEFAULT_SWATCH_COLORS: Record<string, string> = {
  'cognac leather & walnut': '#7a462b',
  'charcoal espresso & smoked oak': '#2b2d31',
  'sage linen & natural oak': '#6f7f6d',
  'warm walnut': '#6a442a',
  'slate charcoal fabric': '#3b4048',
  'sage boucle': '#7d8f7b',
  'natural oak': '#c4a57b',
};

function resolveDefaultEnvironmentImageUrl(config: SpatialViewConfig): string {
  const raw = config.environmentImageUrl;
  if (raw) {
    // @google/model-viewer routes Radiance HDR vs HDRJPG by raw URL suffix (`.hdr`);
    // strip WordPress/CDN `?ver=...` query strings on `.hdr` paths so RGBELoader always runs.
    try {
      const parsed = new URL(raw, window.location.href);
      if (parsed.pathname.toLowerCase().endsWith('.hdr') && parsed.search) {
        parsed.search = '';
        return parsed.toString();
      }
    } catch {
      // Keep raw value
    }
    return raw;
  }
  try {
    return new URL('./assets/studio-softbox.hdr', import.meta.url).href;
  } catch {
    return 'neutral';
  }
}

function slugifyVariant(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function formatDimensions(
  dimsMeters: { x: number; y: number; z: number },
  unit: DimensionUnit
): string {
  const factor = unit === 'in' ? 39.3701 : 100;
  const w = (dimsMeters.x * factor).toFixed(1);
  const h = (dimsMeters.y * factor).toFixed(1);
  const d = (dimsMeters.z * factor).toFixed(1);
  return `${w} x ${h} x ${d} ${unit}`;
}

function extractInternalThreeSceneAndRenderer(
  mv: ModelViewerElement
): { scene: THREE.Object3D | null; renderer: THREE.WebGLRenderer | null } {
  const symbols = Object.getOwnPropertySymbols(mv);
  let scene: THREE.Object3D | null = null;
  let renderer: THREE.WebGLRenderer | null = null;
  for (const sym of symbols) {
    const desc = sym.description || '';
    const val = (mv as unknown as Record<symbol, unknown>)[sym];
    if (!val || typeof val !== 'object') continue;
    if (desc === 'scene' && 'isObject3D' in val) {
      const modelScene = val as THREE.Object3D & {
        model?: THREE.Object3D;
        _renderer?: { threeRenderer?: THREE.WebGLRenderer };
      };
      // Export the loaded glTF model root when present so internal contact-shadow rigs
      // (OrthographicCamera / RenderTarget / ShaderMaterial) are excluded from USDZ export.
      scene =
        modelScene.model && 'isObject3D' in modelScene.model
          ? modelScene.model
          : modelScene;
      if (!renderer && modelScene._renderer?.threeRenderer) {
        renderer = modelScene._renderer.threeRenderer;
      }
    } else if (desc === 'renderer') {
      const r = val as { threeRenderer?: THREE.WebGLRenderer };
      if (r.threeRenderer) {
        renderer = r.threeRenderer;
      }
    }
  }
  return { scene, renderer };
}

export interface SpatialViewerHandle {
  selectSwatch(variantName: string): void;
  toggleRuler(force?: boolean): void;
  setUnit(unit: DimensionUnit): void;
  resetView(): void;
  openAr(): Promise<void>;
  closeDialog(): void;
  destroy(): void;
  getState(): {
    activeVariant: string | null;
    sceneDirty: boolean;
    rulerVisible: boolean;
    unit: DimensionUnit;
    webXrSupported: boolean;
  };
}

export async function mountSpatialViewer(
  rootEl: HTMLElement,
  config: SpatialViewConfig,
  options: HydrateOptions = {}
): Promise<SpatialViewerHandle> {
  const stage = rootEl.querySelector<HTMLElement>('.sv-stage');
  const slot = rootEl.querySelector<HTMLElement>('.sv-viewer-slot');
  const posterLayer = rootEl.querySelector<HTMLElement>('.sv-poster-layer');
  if (!stage || !slot) {
    throw new Error('SpatialView stage markup missing');
  }

  const env = detectArEnvironment();
  const initialParams = parseStatefulArUrl(window.location.href);
  const initialOrbit = config.cameraOrbit || '32deg 74deg 108%';
  const placement = config.placement === 'wall' ? 'wall' : 'floor';
  const arScale = config.arScale === 'auto' ? 'auto' : 'fixed';

  let activeVariant: string | null = null;
  let sceneDirty = false;
  let rulerVisible = false;
  let unit: DimensionUnit = 'cm';
  let webXrSupported = false;
  let usdzExporterInstance: SpatialUsdzExporter | null = null;
  let lastTriggerEl: HTMLElement | null = null;
  let activeXrSession: { end?: () => Promise<void> } | null = null;

  let measuredDimsMeters = {
    x: (config.dimensions?.widthCm ?? 76) / 100,
    y: (config.dimensions?.heightCm ?? 80) / 100,
    z: (config.dimensions?.depthCm ?? 78) / 100,
  };

  // Create <model-viewer> inside reserved aspect-ratio box (zero CLS)
  const mv = document.createElement('model-viewer') as ModelViewerElement;
  mv.src = config.glbUrl;
  if (config.usdzUrl) {
    const iosSrcWithScale =
      arScale === 'fixed' && !config.usdzUrl.includes('#')
        ? `${config.usdzUrl}#allowsContentScaling=0`
        : config.usdzUrl;
    mv.setAttribute('ios-src', iosSrcWithScale);
  }
  mv.alt = `Interactive 3D model of ${config.title}`;
  mv.setAttribute('camera-controls', '');
  mv.setAttribute('ar', '');
  mv.setAttribute('ar-modes', env.arModes);
  mv.setAttribute('ar-placement', placement);
  mv.setAttribute('ar-scale', arScale);
  mv.setAttribute('camera-orbit', initialOrbit);
  mv.setAttribute('tone-mapping', 'commerce');
  mv.setAttribute('shadow-intensity', '1.0');
  mv.setAttribute('shadow-softness', '0.85');
  mv.setAttribute('environment-image', resolveDefaultEnvironmentImageUrl(config));
  mv.setAttribute('exposure', '1.05');
  mv.setAttribute('interaction-prompt', 'none');
  mv.setAttribute('touch-action', 'pan-y');
  mv.setAttribute('reveal', 'auto');
  mv.setAttribute('tabindex', '0');

  // Respect prefers-reduced-motion
  const reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion) {
    mv.removeAttribute('auto-rotate');
  }

  slot.innerHTML = '';
  slot.appendChild(mv);

  // Dimension ruler overlay
  const rulerEl = document.createElement('div');
  rulerEl.className = 'sv-ruler-overlay';
  rulerEl.setAttribute('role', 'status');
  rulerEl.setAttribute('aria-live', 'polite');
  rulerEl.hidden = true;
  rulerEl.innerHTML = `
    <span class="sv-ruler-value" data-sv-ruler-value>${formatDimensions(measuredDimsMeters, unit)}</span>
    <span class="sv-unit-toggle" role="group" aria-label="Dimension unit">
      <button type="button" class="sv-unit-btn" data-sv-unit="cm" aria-pressed="true">cm</button>
      <button type="button" class="sv-unit-btn" data-sv-unit="in" aria-pressed="false">in</button>
    </span>
  `;
  stage.appendChild(rulerEl);

  // Top utility toolbar (Dimensions, Reset View, Fullscreen)
  const topBar = document.createElement('div');
  topBar.className = 'sv-toolbar-top';
  topBar.innerHTML = `
    <button type="button" class="sv-btn sv-btn-icon" data-sv-action="ruler" aria-pressed="false" aria-label="Toggle dimensions" title="Dimensions">
      ${ICONS.ruler}<span>Dimensions</span>
    </button>
    <button type="button" class="sv-btn sv-btn-icon" data-sv-action="reset" aria-label="Reset camera view" title="Reset view">
      ${ICONS.reset}
    </button>
    <button type="button" class="sv-btn sv-btn-icon" data-sv-action="fullscreen" aria-label="Toggle fullscreen" title="Fullscreen">
      ${ICONS.fullscreen}
    </button>
  `;
  stage.appendChild(topBar);

  // Bottom bar (Material Swatches + View in Your Room AR CTA)
  const bottomBar = document.createElement('div');
  bottomBar.className = 'sv-controls-bottom';

  const swatchBar = document.createElement('div');
  swatchBar.className = 'sv-swatch-bar';
  swatchBar.setAttribute('role', 'radiogroup');
  swatchBar.setAttribute('aria-label', 'Material finish');
  swatchBar.hidden = true;

  const arBtn = document.createElement('button');
  arBtn.type = 'button';
  arBtn.className = 'sv-btn sv-btn-primary';
  arBtn.setAttribute('data-sv-action', 'ar');
  arBtn.innerHTML = `${ICONS.arBox}<span>View in Your Room</span>`;

  bottomBar.appendChild(swatchBar);
  bottomBar.appendChild(arBtn);
  stage.appendChild(bottomBar);

  // Modal dialog backdrop (Desktop QR handoff / Social WKWebView Safari handoff)
  const dialogBackdrop = document.createElement('div');
  dialogBackdrop.className = 'sv-dialog-backdrop';
  dialogBackdrop.hidden = true;
  dialogBackdrop.innerHTML = `
    <div class="sv-dialog" role="dialog" aria-modal="true" aria-labelledby="sv-dialog-title-${escapeHtml(config.id)}">
      <div class="sv-dialog-header">
        <h3 class="sv-dialog-title" id="sv-dialog-title-${escapeHtml(config.id)}" data-sv-dialog-title></h3>
        <button type="button" class="sv-dialog-close" data-sv-dialog-close aria-label="Close dialog">${ICONS.close}</button>
      </div>
      <div class="sv-dialog-body" data-sv-dialog-body></div>
    </div>
  `;
  rootEl.appendChild(dialogBackdrop);

  const rulerValueEl = rulerEl.querySelector<HTMLElement>('[data-sv-ruler-value]')!;
  const rulerToggleBtn = topBar.querySelector<HTMLButtonElement>('[data-sv-action="ruler"]')!;
  const resetBtn = topBar.querySelector<HTMLButtonElement>('[data-sv-action="reset"]')!;
  const fullscreenBtn = topBar.querySelector<HTMLButtonElement>('[data-sv-action="fullscreen"]')!;
  const dialogTitleEl = dialogBackdrop.querySelector<HTMLElement>('[data-sv-dialog-title]')!;
  const dialogBodyEl = dialogBackdrop.querySelector<HTMLElement>('[data-sv-dialog-body]')!;
  const dialogCloseBtn = dialogBackdrop.querySelector<HTMLButtonElement>('[data-sv-dialog-close]')!;

  function updateRulerText(): void {
    rulerValueEl.textContent = formatDimensions(measuredDimsMeters, unit);
    const unitBtns = rulerEl.querySelectorAll<HTMLButtonElement>('[data-sv-unit]');
    unitBtns.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.svUnit === unit));
    });
  }

  function setUnit(nextUnit: DimensionUnit): void {
    unit = nextUnit;
    updateRulerText();
    rootEl.dispatchEvent(
      new CustomEvent('spatialview:unit-change', { detail: { unit } })
    );
  }

  function toggleRuler(force?: boolean): void {
    rulerVisible = force !== undefined ? force : !rulerVisible;
    rulerEl.hidden = !rulerVisible;
    rulerToggleBtn.setAttribute('aria-pressed', String(rulerVisible));
    if (rulerVisible) {
      updateRulerText();
    }
  }

  function getActiveStatefulUrl(): string {
    const base = config.productUrl || window.location.href;
    return buildStatefulArUrl(base, {
      variationId: config.variationId,
      material: activeVariant ? slugifyVariant(activeVariant) : undefined,
      autoAr: true,
    });
  }

  let resolvedSwatches: SwatchOption[] = [];

  function renderSwatches(swatches: SwatchOption[]): void {
    resolvedSwatches = swatches;
    if (swatches.length === 0) {
      swatchBar.hidden = true;
      swatchBar.innerHTML = '';
      return;
    }
    swatchBar.hidden = false;
    swatchBar.innerHTML = swatches
      .map((s, idx) => {
        const selected = activeVariant
          ? s.variantName === activeVariant || s.id === slugifyVariant(activeVariant)
          : idx === 0;
        return `<button type="button" class="sv-swatch-btn" role="radio" aria-checked="${selected}" data-sv-variant="${escapeHtml(s.variantName)}" data-sv-swatch-id="${escapeHtml(s.id)}">
          <span class="sv-swatch-chip" style="background:${escapeHtml(s.color)}" aria-hidden="true"></span>
          <span>${escapeHtml(s.label)}</span>
        </button>`;
      })
      .join('');
  }

  function selectSwatch(variantOrId: string, markDirty = true): void {
    const match = resolvedSwatches.find(
      (s) =>
        s.variantName.toLowerCase() === variantOrId.toLowerCase() ||
        s.id.toLowerCase() === variantOrId.toLowerCase() ||
        slugifyVariant(s.variantName) === slugifyVariant(variantOrId)
    );
    const targetName = match ? match.variantName : variantOrId;
    const changed = activeVariant !== null && activeVariant !== targetName;
    activeVariant = targetName;

    try {
      mv.variantName = targetName;
    } catch {
      // Variant list may still be loading
    }

    if (markDirty && changed) {
      sceneDirty = true;
      // Invariant 3: remove static ios-src once scene mutates so iOS Quick Look uses live SpatialUsdzExporter
      mv.removeAttribute('ios-src');
      if (usdzExporterInstance) {
        usdzExporterInstance.markSceneDirty();
      }
    }

    const buttons = swatchBar.querySelectorAll<HTMLButtonElement>('[data-sv-variant]');
    buttons.forEach((btn) => {
      const isSelected = btn.dataset.svVariant === targetName;
      btn.setAttribute('aria-checked', String(isSelected));
    });

    // Reflect selected material in page query string without reloading
    try {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('sv_mat', slugifyVariant(targetName));
      window.history.replaceState(null, '', nextUrl.toString());
    } catch {
      // Ignore restricted history contexts
    }

    rootEl.dispatchEvent(
      new CustomEvent('spatialview:swatch-change', {
        detail: { variantName: targetName, slug: slugifyVariant(targetName), sceneDirty },
      })
    );
  }

  function resetView(): void {
    mv.cameraOrbit = initialOrbit;
    mv.cameraTarget = 'auto auto auto';
    mv.fieldOfView = 'auto';
    if (typeof mv.jumpCameraToGoal === 'function') {
      mv.jumpCameraToGoal();
    }
  }

  function closeDialog(): void {
    dialogBackdrop.hidden = true;
    if (lastTriggerEl) {
      lastTriggerEl.focus();
      lastTriggerEl = null;
    }
  }

  function wireCopyButton(copyBtn: HTMLButtonElement, targetUrl: string): void {
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(targetUrl);
      } catch {
        const input = dialogBodyEl.querySelector<HTMLInputElement>('.sv-dialog-url-input');
        if (input) {
          input.select();
          document.execCommand('copy');
        }
      }
      copyBtn.innerHTML = `${ICONS.check}<span>Copied</span>`;
      window.setTimeout(() => {
        copyBtn.innerHTML = `${ICONS.copy}<span>Copy</span>`;
      }, 2000);
    });
  }

  function openDesktopQrDialog(): void {
    const arUrl = getActiveStatefulUrl();
    const finishText = activeVariant
      ? `Selected finish: ${activeVariant}. Scan with your phone camera to open AR.`
      : 'Scan with your phone camera to view this product in your space.';
    dialogTitleEl.textContent = 'View in Your Room';
    dialogBodyEl.innerHTML = `
      <div class="sv-qr-frame" data-sv-qr-frame>${renderQrSvg(arUrl)}</div>
      <p class="sv-dialog-text">${escapeHtml(finishText)}</p>
      <div class="sv-dialog-url-row">
        <input type="text" readonly class="sv-dialog-url-input" value="${escapeHtml(arUrl)}" aria-label="Stateful mobile AR link" />
        <button type="button" class="sv-btn sv-btn-icon" data-sv-copy-url>${ICONS.copy}<span>Copy</span></button>
      </div>
    `;
    const copyBtn = dialogBodyEl.querySelector<HTMLButtonElement>('[data-sv-copy-url]')!;
    wireCopyButton(copyBtn, arUrl);
    dialogBackdrop.hidden = false;
    dialogBackdrop.dataset.dialogMode = 'qr';
    dialogCloseBtn.focus();
  }

  function openSocialWkWebViewDialog(): void {
    const arUrl = getActiveStatefulUrl();
    const appLabel = env.socialAppName || 'this in-app browser';
    dialogTitleEl.textContent = 'Open in Safari for AR';
    dialogBodyEl.innerHTML = `
      <p class="sv-dialog-text">AR Quick Look is blocked inside ${escapeHtml(appLabel)}. Copy this link and open it in Safari to place the item at true scale with your selected finish.</p>
      <div class="sv-dialog-url-row">
        <input type="text" readonly class="sv-dialog-url-input" value="${escapeHtml(arUrl)}" aria-label="Safari AR deep link" />
        <button type="button" class="sv-btn sv-btn-primary sv-btn-icon" data-sv-copy-url>${ICONS.copy}<span>Copy link</span></button>
      </div>
    `;
    const copyBtn = dialogBodyEl.querySelector<HTMLButtonElement>('[data-sv-copy-url]')!;
    wireCopyButton(copyBtn, arUrl);
    dialogBackdrop.hidden = false;
    dialogBackdrop.dataset.dialogMode = 'wkwebview';
    dialogCloseBtn.focus();
  }

  async function ensureUsdzExporter(): Promise<SpatialUsdzExporter> {
    if (!usdzExporterInstance) {
      const mod = await import('./usdz-exporter');
      usdzExporterInstance = new mod.SpatialUsdzExporter();
      if (sceneDirty) {
        usdzExporterInstance.markSceneDirty();
      }
    }
    return usdzExporterInstance;
  }

  async function openAr(): Promise<void> {
    lastTriggerEl = document.activeElement as HTMLElement | null;
    const liveEnv = detectArEnvironment();
    webXrSupported = await probeWebXrImmersiveAr();

    // 1. Social WKWebView guard (Instagram, TikTok, Facebook, LinkedIn, etc.)
    if (liveEnv.tier === 'ios-wkwebview-blocked') {
      openSocialWkWebViewDialog();
      rootEl.dispatchEvent(
        new CustomEvent('spatialview:ar-handoff', {
          detail: { mode: 'wkwebview-safari-sheet', url: getActiveStatefulUrl() },
        })
      );
      return;
    }

    // 2. iOS Safari / Apple-permitted iOS browsers -> Static USDZ or Live SpatialUsdzExporter
    if (liveEnv.tier === 'ios-quicklook') {
      const exporter = await ensureUsdzExporter();
      if (exporter.shouldUseStaticUsdz(config.usdzUrl)) {
        exporter.launchQuickLookUrl(config.usdzUrl!, rootEl, { arScale });
        rootEl.dispatchEvent(
          new CustomEvent('spatialview:ar-handoff', {
            detail: { mode: 'quick-look-static', url: config.usdzUrl },
          })
        );
        return;
      }

      const { scene, renderer } = extractInternalThreeSceneAndRenderer(mv);
      if (scene) {
        const expectedHeightMeters =
          config.dimensions?.heightCm && config.dimensions.heightCm > 0
            ? config.dimensions.heightCm / 100
            : undefined;
        const blobUrl = await exporter.exportToBlobUrl(scene, renderer, {
          placement,
          arScale,
          expectedHeightMeters,
        });
        exporter.launchQuickLookUrl(blobUrl, rootEl, { placement, arScale });
        rootEl.dispatchEvent(
          new CustomEvent('spatialview:ar-handoff', {
            detail: { mode: 'quick-look-dynamic', placement, sceneDirty },
          })
        );
        return;
      }
      await mv.activateAR();
      return;
    }

    // 3. WebXR immersive-ar (Android Chrome / Samsung Internet / Meta iwer emulator)
    if (webXrSupported) {
      const xr = (
        navigator as Navigator & {
          xr: {
            requestSession: (
              mode: string,
              init?: Record<string, unknown>
            ) => Promise<{ end?: () => Promise<void> }>;
          };
        }
      ).xr;
      try {
        if (mv.canActivateAR) {
          await mv.activateAR();
        } else {
          activeXrSession = await xr.requestSession('immersive-ar', {
            optionalFeatures: ['hit-test', 'dom-overlay'],
            domOverlay: { root: stage },
          });
        }
        rootEl.setAttribute('data-sv-webxr-active', 'true');
        rootEl.dispatchEvent(
          new CustomEvent('spatialview:ar-session', {
            detail: { mode: 'webxr', placement, activeVariant },
          })
        );
        return;
      } catch (err) {
        rootEl.dispatchEvent(
          new CustomEvent('spatialview:ar-error', {
            detail: { mode: 'webxr', error: String(err) },
          })
        );
      }
    }

    // 4. Android Scene Viewer fallback (HTTPS GLB URL)
    if (liveEnv.tier === 'android-scene-viewer') {
      await mv.activateAR();
      rootEl.dispatchEvent(
        new CustomEvent('spatialview:ar-handoff', {
          detail: { mode: 'scene-viewer', glbUrl: config.glbUrl },
        })
      );
      return;
    }

    // 5. Desktop QR handoff modal
    openDesktopQrDialog();
    rootEl.dispatchEvent(
      new CustomEvent('spatialview:ar-handoff', {
        detail: { mode: 'desktop-qr', url: getActiveStatefulUrl() },
      })
    );
  }

  // Event listeners
  swatchBar.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-sv-variant]');
    if (!btn || !btn.dataset.svVariant) return;
    selectSwatch(btn.dataset.svVariant, true);
  });

  rulerToggleBtn.addEventListener('click', () => toggleRuler());
  rulerEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-sv-unit]');
    if (!btn) return;
    setUnit(btn.dataset.svUnit === 'in' ? 'in' : 'cm');
  });

  resetBtn.addEventListener('click', () => resetView());

  fullscreenBtn.addEventListener('click', () => {
    if (document.fullscreenElement === stage) {
      void document.exitFullscreen();
    } else if (typeof stage.requestFullscreen === 'function') {
      void stage.requestFullscreen();
    }
  });

  arBtn.addEventListener('click', () => {
    void openAr();
  });

  dialogCloseBtn.addEventListener('click', () => closeDialog());
  dialogBackdrop.addEventListener('click', (e) => {
    if (e.target === dialogBackdrop) {
      closeDialog();
    }
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !dialogBackdrop.hidden) {
      e.preventDefault();
      closeDialog();
    }
  };
  document.addEventListener('keydown', onKeyDown);

  // Sync glTF model metadata once loaded
  mv.addEventListener('load', () => {
    if (posterLayer) {
      posterLayer.setAttribute('data-hidden', 'true');
    }

    try {
      const dims = mv.getDimensions();
      if (dims && dims.x > 0 && dims.y > 0 && dims.z > 0) {
        measuredDimsMeters = { x: dims.x, y: dims.y, z: dims.z };
        updateRulerText();
      }
    } catch {
      // Keep fallback configured dimensions
    }

    const gltfVariants = Array.isArray(mv.availableVariants)
      ? mv.availableVariants
      : [];
    const configuredSwatches = config.swatches || [];

    let mergedSwatches: SwatchOption[] = [];
    if (configuredSwatches.length > 0) {
      mergedSwatches = configuredSwatches;
    } else if (gltfVariants.length > 0) {
      mergedSwatches = gltfVariants.map((name) => ({
        id: slugifyVariant(name),
        label: name,
        variantName: name,
        color: DEFAULT_SWATCH_COLORS[name.toLowerCase()] || '#8a857d',
      }));
    }

    renderSwatches(mergedSwatches);

    const requestedMat = options.initialMaterial || initialParams.material;
    if (requestedMat && mergedSwatches.length > 0) {
      selectSwatch(requestedMat, false);
    } else if (mergedSwatches.length > 0) {
      activeVariant = mergedSwatches[0].variantName;
    }

    rootEl.setAttribute('data-sv-hydrated', 'true');
    rootEl.dispatchEvent(
      new CustomEvent('spatialview:ready', {
        detail: {
          variants: mergedSwatches.map((s) => s.variantName),
          dimensionsMeters: measuredDimsMeters,
        },
      })
    );
  });

  // Render pre-configured swatches immediately so controls feel instant
  if (config.swatches && config.swatches.length > 0) {
    renderSwatches(config.swatches);
    activeVariant = config.swatches[0].variantName;
  }

  // Probe WebXR capability proactively
  webXrSupported = await probeWebXrImmersiveAr();
  if (webXrSupported) {
    rootEl.setAttribute('data-sv-webxr-supported', 'true');
  }

  if (options.openAr) {
    await openAr();
  }

  return {
    selectSwatch: (name) => selectSwatch(name, true),
    toggleRuler,
    setUnit,
    resetView,
    openAr,
    closeDialog,
    destroy: () => {
      document.removeEventListener('keydown', onKeyDown);
      if (activeXrSession && typeof activeXrSession.end === 'function') {
        void activeXrSession.end();
      }
      usdzExporterInstance?.dispose();
    },
    getState: () => ({
      activeVariant,
      sceneDirty,
      rulerVisible,
      unit,
      webXrSupported,
    }),
  };
}
