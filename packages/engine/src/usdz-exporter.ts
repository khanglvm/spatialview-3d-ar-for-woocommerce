/**
 * SpatialUsdzExporter: KTX2-safe, strictly grounded, vertical-wall-capable,
 * Quick Look UV-compatible runtime USDZ exporter for iOS AR Quick Look.
 *
 * Solves four verified @google/model-viewer v4.4.0 / Three.js r187 failure modes:
 *   1. Decouples the exported model from <model-viewer>'s internal target/pivot centering offset
 *      and strictly normalizes world bounds (floor: minY = 0.000, centerX/Z = 0; wall: maxZ = 0.000,
 *      centerX/Y = 0) using a temporary wrapper restored cleanly in `finally` with zero visual jump.
 *   2. Applies an optional metric scale guard when `expectedHeightMeters` deviates by > 5x
 *      (e.g. cm/mm unit mistakes) while keeping exact 1:1 metric scale for authored models.
 *   3. Wires WebGLTextureUtils(renderer) before parseAsync() so KTX2 compressed textures export cleanly.
 *   4. Sets includeAnchoringProperties: true, planeAnchoring.alignment ('horizontal' | 'vertical'),
 *      quickLookCompatible: true, and tracks sceneDirty for static vs live swatch-switched USDZ.
 */

import * as THREE from 'three';
import { USDZExporter } from 'three/examples/jsm/exporters/USDZExporter.js';
import * as WebGLTextureUtils from 'three/examples/jsm/utils/WebGLTextureUtils.js';

export interface SpatialUsdzExportOptions {
  placement?: 'floor' | 'wall';
  arScale?: 'fixed' | 'auto';
  maxTextureSize?: number;
  quickLookCompatible?: boolean;
  expectedHeightMeters?: number;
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

export interface GroundingNormalizationResult {
  scaleApplied: number;
  offsetApplied: { x: number; y: number; z: number };
  normalizedBounds: {
    min: { x: number; y: number; z: number };
    max: { x: number; y: number; z: number };
  };
}

/**
 * Computes exact world-space Box3 of visible meshes under `root`, mirroring
 * USDZExporter's `onlyVisible: true` behavior so hidden helper/shadow planes
 * cannot distort floor grounding or centering.
 */
export function computeVisibleBoundingBox(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const meshBox = new THREE.Box3();

  const walk = (node: THREE.Object3D): void => {
    if (!node.visible) return;
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      if (!mesh.geometry.boundingBox) {
        mesh.geometry.computeBoundingBox();
      }
      if (mesh.geometry.boundingBox && !mesh.geometry.boundingBox.isEmpty()) {
        meshBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
        box.union(meshBox);
      }
    }
    for (let i = 0; i < node.children.length; i++) {
      walk(node.children[i]);
    }
  };

  walk(root);
  return box;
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

/**
 * Applies strict AR grounding & optional unit-error scale guard to a temporary
 * identity wrapper group holding the target model/scene.
 */
function normalizeWrapperForAr(
  wrapper: THREE.Group,
  options: SpatialUsdzExportOptions
): GroundingNormalizationResult {
  const placement = options.placement === 'wall' ? 'wall' : 'floor';

  wrapper.position.set(0, 0, 0);
  wrapper.rotation.set(0, 0, 0);
  wrapper.scale.set(1, 1, 1);
  wrapper.updateMatrix();
  wrapper.updateMatrixWorld(true);

  let box = computeVisibleBoundingBox(wrapper);
  if (box.isEmpty()) {
    // Fallback to Three's standard Box3 if custom geometry lacks boundingBox
    box = new THREE.Box3().setFromObject(wrapper);
  }

  let scaleApplied = 1;
  if (!box.isEmpty()) {
    const rawHeight = box.max.y - box.min.y;
    const expected = options.expectedHeightMeters;
    if (
      typeof expected === 'number' &&
      expected > 0 &&
      rawHeight > 0 &&
      (rawHeight > expected * 5 || rawHeight < expected / 5)
    ) {
      scaleApplied = expected / rawHeight;
      wrapper.scale.setScalar(scaleApplied);
      wrapper.updateMatrix();
      wrapper.updateMatrixWorld(true);
      box = computeVisibleBoundingBox(wrapper);
    }

    const center = box.getCenter(new THREE.Vector3());
    if (placement === 'wall') {
      wrapper.position.set(-center.x, -center.y, -box.max.z);
    } else {
      wrapper.position.set(-center.x, -box.min.y, -center.z);
    }
    wrapper.updateMatrix();
    wrapper.updateMatrixWorld(true);
  }

  const finalBox = computeVisibleBoundingBox(wrapper);
  return {
    scaleApplied,
    offsetApplied: {
      x: wrapper.position.x,
      y: wrapper.position.y,
      z: wrapper.position.z,
    },
    normalizedBounds: {
      min: { x: finalBox.min.x, y: finalBox.min.y, z: finalBox.min.z },
      max: { x: finalBox.max.x, y: finalBox.max.y, z: finalBox.max.z },
    },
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

    // Decouple cleanly from any <model-viewer> parent transform (target/pivot)
    // and restore synchronously inside `finally` so live WebGL rendering never jumps.
    const originalParent = scene.parent;
    const originalIndex = originalParent ? originalParent.children.indexOf(scene) : -1;
    const originalMatrixAutoUpdate = scene.matrixAutoUpdate;
    const originalPos = scene.position.clone();
    const originalQuat = scene.quaternion.clone();
    const originalScale = scene.scale.clone();
    const originalMatrix = scene.matrix.clone();

    const wrapper = new THREE.Group();
    wrapper.name = 'SpatialViewGroundedRoot';

    try {
      // Reparent directly without dispatching scene-graph remove/add side-effects
      if (originalParent && originalIndex !== -1) {
        originalParent.children.splice(originalIndex, 1);
      }
      scene.parent = wrapper;
      wrapper.children.push(scene);

      // Ensure local matrix matches TRS before computing bounds and exporting
      scene.updateMatrix();
      normalizeWrapperForAr(wrapper, options);

      return await exporter.parseAsync(
        wrapper,
        exportOpts as unknown as Parameters<USDZExporter['parseAsync']>[1]
      );
    } finally {
      const idxInWrapper = wrapper.children.indexOf(scene);
      if (idxInWrapper !== -1) {
        wrapper.children.splice(idxInWrapper, 1);
      }
      scene.parent = originalParent;
      if (originalParent) {
        if (originalIndex >= 0 && originalIndex <= originalParent.children.length) {
          originalParent.children.splice(originalIndex, 0, scene);
        } else {
          originalParent.children.push(scene);
        }
      }
      scene.position.copy(originalPos);
      scene.quaternion.copy(originalQuat);
      scene.scale.copy(originalScale);
      scene.matrix.copy(originalMatrix);
      scene.matrixAutoUpdate = originalMatrixAutoUpdate;
      if (originalParent) {
        originalParent.updateMatrixWorld(true);
      } else {
        scene.updateMatrixWorld(true);
      }
    }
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
