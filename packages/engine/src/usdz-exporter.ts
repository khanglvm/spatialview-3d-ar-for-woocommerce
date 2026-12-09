/**
 * SpatialUsdzExporter: KTX2-safe, vertical-wall-capable, Quick Look UV-compatible
 * runtime USDZ exporter for iOS AR Quick Look.
 *
 * Solves three verified @google/model-viewer v4.4.0 / Three.js r187 failure modes:
 *   1. Wires WebGLTextureUtils(renderer) before parseAsync() so KTX2 compressed textures export cleanly.
 *   2. Sets includeAnchoringProperties: true and planeAnchoring.alignment = 'vertical' for wall placement.
 *   3. Sets quickLookCompatible: true whenever tiled UVs are present (or explicitly requested).
 *   4. Tracks sceneDirty so static .usdz launches when untouched and live export runs after swatch swaps.
 */

import type * as THREE from 'three';
import { USDZExporter } from 'three/examples/jsm/exporters/USDZExporter.js';
import * as WebGLTextureUtils from 'three/examples/jsm/utils/WebGLTextureUtils.js';

export interface SpatialUsdzExportOptions {
  placement?: 'floor' | 'wall';
  arScale?: 'fixed' | 'auto';
  maxTextureSize?: number;
  quickLookCompatible?: boolean;
  filename?: string;
}

export interface UsdzExportPayload {
  includeAnchoringProperties: boolean;
  ar: {
    anchoring: { type: 'plane' };
    planeAnchoring: { alignment: 'horizontal' | 'vertical' };
  };
  maxTextureSize: number;
  quickLookCompatible: boolean;
}

export function sceneHasTiledUvTransforms(root: THREE.Object3D): boolean {
  let tiled = false;
  root.traverse((node) => {
    if (tiled) return;
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of materials) {
      const m = mat as unknown as Record<string, unknown>;
      const textureSlots = [
        'map',
        'normalMap',
        'roughnessMap',
        'metalnessMap',
        'aoMap',
        'emissiveMap',
      ];
      for (const slot of textureSlots) {
        const tex = m[slot] as THREE.Texture | undefined;
        if (!tex) continue;
        if (
          tex.repeat.x !== 1 ||
          tex.repeat.y !== 1 ||
          tex.offset.x !== 0 ||
          tex.offset.y !== 0 ||
          tex.rotation !== 0
        ) {
          tiled = true;
          return;
        }
      }
    }
  });
  return tiled;
}

export function buildUsdzExportOptions(
  root: THREE.Object3D | null,
  options: SpatialUsdzExportOptions = {}
): UsdzExportPayload {
  const placement = options.placement === 'wall' ? 'wall' : 'floor';
  const defaultMaxTex = placement === 'wall' ? 2048 : 1024;
  const tiled = root ? sceneHasTiledUvTransforms(root) : false;

  return {
    includeAnchoringProperties: true,
    ar: {
      anchoring: { type: 'plane' },
      planeAnchoring: {
        alignment: placement === 'wall' ? 'vertical' : 'horizontal',
      },
    },
    maxTextureSize: options.maxTextureSize ?? defaultMaxTex,
    quickLookCompatible: options.quickLookCompatible ?? (tiled || true),
  };
}

export class SpatialUsdzExporter {
  private sceneDirty = false;
  private cachedBlobUrl: string | null = null;
  private revokeTimers: number[] = [];

  public markSceneDirty(): void {
    this.sceneDirty = true;
    this.invalidateCache();
  }

  public isSceneDirty(): boolean {
    return this.sceneDirty;
  }

  public shouldUseStaticUsdz(staticUsdzUrl?: string): boolean {
    return Boolean(staticUsdzUrl && !this.sceneDirty);
  }

  public invalidateCache(): void {
    if (this.cachedBlobUrl) {
      const stale = this.cachedBlobUrl;
      this.cachedBlobUrl = null;
      this.scheduleRevoke(stale, 60_000);
    }
  }

  public async exportToUint8Array(
    scene: THREE.Object3D,
    renderer: THREE.WebGLRenderer | null,
    options: SpatialUsdzExportOptions = {}
  ): Promise<Uint8Array> {
    const exporter = new USDZExporter();
    const exportOpts = buildUsdzExportOptions(scene, options);
    exporter.setTextureUtils({
      decompress: (texture: THREE.CompressedTexture, maxSize?: number) =>
        WebGLTextureUtils.decompress(
          texture,
          maxSize ?? exportOpts.maxTextureSize,
          renderer ?? undefined
        ),
    } as unknown as Parameters<USDZExporter['setTextureUtils']>[0]);
    return exporter.parseAsync(
      scene,
      exportOpts as unknown as Parameters<USDZExporter['parseAsync']>[1]
    );
  }

  public async exportToBlobUrl(
    scene: THREE.Object3D,
    renderer: THREE.WebGLRenderer | null,
    options: SpatialUsdzExportOptions = {}
  ): Promise<string> {
    if (this.cachedBlobUrl) {
      return this.cachedBlobUrl;
    }
    const bytes = await this.exportToUint8Array(scene, renderer, options);
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    const blob = new Blob([buffer], { type: 'model/vnd.usdz+zip' });
    const url = URL.createObjectURL(blob);
    this.cachedBlobUrl = url;
    return url;
  }

  public launchQuickLookUrl(
    href: string,
    container: HTMLElement | ShadowRoot,
    options: SpatialUsdzExportOptions = {}
  ): HTMLAnchorElement {
    const fragment =
      options.arScale === 'auto' ? '' : '#allowsContentScaling=0';
    const finalHref = href.includes('#') ? href : `${href}${fragment}`;

    const anchor = document.createElement('a');
    anchor.setAttribute('rel', 'ar');
    anchor.setAttribute('download', options.filename || 'spatialview-model.usdz');
    anchor.setAttribute('href', finalHref);
    anchor.style.position = 'fixed';
    anchor.style.opacity = '0';
    anchor.style.pointerEvents = 'none';
    anchor.style.width = '1px';
    anchor.style.height = '1px';

    // iOS 16+ Quick Look requires an <img> first child connected in the active DOM
    const img = document.createElement('img');
    img.alt = '';
    img.width = 1;
    img.height = 1;
    anchor.appendChild(img);

    container.appendChild(anchor);
    anchor.click();

    window.setTimeout(() => {
      anchor.remove();
    }, 1000);

    if (href.startsWith('blob:') && href !== this.cachedBlobUrl) {
      this.scheduleRevoke(href, 60_000);
    }
    return anchor;
  }

  public dispose(): void {
    for (const id of this.revokeTimers) {
      window.clearTimeout(id);
    }
    this.revokeTimers = [];
    if (this.cachedBlobUrl) {
      URL.revokeObjectURL(this.cachedBlobUrl);
      this.cachedBlobUrl = null;
    }
  }

  private scheduleRevoke(url: string, delayMs: number): void {
    if (typeof window === 'undefined') return;
    const id = window.setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore already-revoked object URLs
      }
    }, delayMs);
    this.revokeTimers.push(id);
  }
}
