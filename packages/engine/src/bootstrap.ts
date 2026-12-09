/**
 * SpatialView 3D & AR Poster-First Bootstrapper (< 6 KB gzipped).
 * Zero Three.js or <model-viewer> bytes in the initial bundle.
 * Reserves exact aspect ratio (CLS = 0.00) and lazily imports spatialview-viewer.js
 * only on user interaction, ?sv_ar=1 deep link, or opt-in IntersectionObserver.
 */

import './styles.css';
import { parseStatefulArUrl } from './env-detect';
import type { HydrateOptions, SpatialViewConfig } from './types';

type ViewerModule = typeof import('./viewer');

const hydratedRoots = new WeakMap<HTMLElement, Promise<unknown>>();
let viewerModulePromise: Promise<ViewerModule> | null = null;

function loadViewerModule(customUrl?: string): Promise<ViewerModule> {
  if (!viewerModulePromise) {
    if (customUrl) {
      viewerModulePromise = import(/* @vite-ignore */ customUrl) as Promise<ViewerModule>;
    } else {
      const resolvedUrl = new URL('./spatialview-viewer.js', import.meta.url).href;
      viewerModulePromise = import(/* @vite-ignore */ resolvedUrl) as Promise<ViewerModule>;
    }
  }
  return viewerModulePromise;
}

function parseConfig(root: HTMLElement): SpatialViewConfig | null {
  const raw = root.getAttribute('data-sv-config');
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SpatialViewConfig;
  } catch {
    return null;
  }
}

async function hydrateStage(
  root: HTMLElement,
  config: SpatialViewConfig,
  options: HydrateOptions = {}
): Promise<unknown> {
  const existing = hydratedRoots.get(root);
  if (existing) {
    const handle = (await existing) as { openAr?: () => Promise<void> } | undefined;
    if (options.openAr && handle && typeof handle.openAr === 'function') {
      await handle.openAr();
    }
    return existing;
  }

  root.setAttribute('data-sv-loading', 'true');
  const promise = loadViewerModule(config.viewerModuleUrl)
    .then((mod) => mod.mountSpatialViewer(root, config, options))
    .finally(() => {
      root.removeAttribute('data-sv-loading');
    });

  hydratedRoots.set(root, promise);
  return promise;
}

function ensurePosterMarkup(root: HTMLElement, config: SpatialViewConfig): void {
  const stage = root.querySelector<HTMLElement>('.sv-stage');
  if (!stage) return;

  if (config.aspectRatio) {
    stage.style.setProperty('--sv-aspect', config.aspectRatio);
  }
}

export function initSpatialViewRoots(scope: ParentNode = document): void {
  const roots = scope.querySelectorAll<HTMLElement>('.sv-root[data-sv-config]');
  const urlParams = parseStatefulArUrl(window.location.href);

  roots.forEach((root) => {
    if (root.dataset.svBootstrapped === 'true') return;
    const config = parseConfig(root);
    if (!config || !config.glbUrl) return;

    root.dataset.svBootstrapped = 'true';
    ensurePosterMarkup(root, config);

    const onTriggerClick = (e: Event) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-sv-hydrate]');
      if (!btn) return;
      e.preventDefault();
      const mode = btn.getAttribute('data-sv-hydrate');
      void hydrateStage(root, config, {
        openAr: mode === 'ar',
        initialMaterial: urlParams.material,
      });
    };
    root.addEventListener('click', onTriggerClick);

    // Optional WooCommerce gallery toggle bridge buttons targeting this stage id
    if (config.id) {
      const externalTriggers = document.querySelectorAll<HTMLElement>(
        `[data-sv-target="${CSS.escape(config.id)}"]`
      );
      externalTriggers.forEach((trigger) => {
        trigger.addEventListener('click', (ev) => {
          ev.preventDefault();
          const mode = trigger.getAttribute('data-sv-open-mode');
          root.scrollIntoView({ behavior: 'smooth', block: 'center' });
          void hydrateStage(root, config, {
            openAr: mode === 'ar',
            initialMaterial: urlParams.material,
          });
        });
      });
    }

    // Auto-hydrate if arriving via stateful AR deep link (?sv_ar=1)
    if (urlParams.autoAr) {
      void hydrateStage(root, config, {
        openAr: true,
        initialMaterial: urlParams.material,
      });
      return;
    }

    // Opt-in scroll hydration via IntersectionObserver
    if (config.autoHydrate && typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              observer.disconnect();
              void hydrateStage(root, config, {
                initialMaterial: urlParams.material,
              });
              break;
            }
          }
        },
        { rootMargin: '200px' }
      );
      observer.observe(root);
    }
  });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initSpatialViewRoots());
  } else {
    initSpatialViewRoots();
  }
}
