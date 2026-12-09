import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  SpatialUsdzExporter,
  buildUsdzExportOptions,
  computeVisibleBoundingBox,
} from '../../packages/engine/src/usdz-exporter';

/**
 * Minimal uncompressed ZIP reader (USDZ mandates CM_STORE = 0) to extract
 * `model.usda` and `geometries/*.usda` directly from exported USDZ bytes.
 */
function unzipUsdzFiles(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files = new Map<string, Uint8Array>();
  let offset = 0;

  while (offset + 30 <= bytes.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break; // Local file header PK\x03\x04
    const method = view.getUint16(offset + 8, true);
    expect(method).toBe(0); // USDZ must use CM_STORE
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const name = new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLen));
    const dataStart = nameStart + nameLen + extraLen;
    files.set(name, bytes.subarray(dataStart, dataStart + compSize));
    offset = dataStart + compSize;
  }

  return files;
}

/**
 * Parses a USD 4x4 row-major transform matrix:
 * `matrix4d xformOp:transform = ( (r00, r01, r02, r03), (r10, ...), (r20, ...), (r30, ...) )`
 */
function parseUsdMatrix(matStr: string): number[][] {
  const rows = [...matStr.matchAll(/\(\s*([-\deE.+]+)\s*,\s*([-\deE.+]+)\s*,\s*([-\deE.+]+)\s*,\s*([-\deE.+]+)\s*\)/g)];
  if (rows.length !== 4) {
    throw new Error(`Expected 4 rows in USD matrix, got ${rows.length}: ${matStr}`);
  }
  return rows.map((r) => [Number(r[1]), Number(r[2]), Number(r[3]), Number(r[4])]);
}

function mulRowVecMat4(v: [number, number, number], m: number[][]): [number, number, number] {
  const [x, y, z] = v;
  return [
    x * m[0][0] + y * m[1][0] + z * m[2][0] + m[3][0],
    x * m[0][1] + y * m[1][1] + z * m[2][1] + m[3][1],
    x * m[0][2] + y * m[1][2] + z * m[2][2] + m[3][2],
  ];
}

/**
 * Extracts all `matrix4d xformOp:transform` matrices in hierarchy order from `model.usda`
 * and transforms every vertex from all `geometries/*.usda` files through the USD transform chain.
 */
function computeExportedUsdWorldBounds(files: Map<string, Uint8Array>): {
  min: [number, number, number];
  max: [number, number, number];
  center: [number, number, number];
  size: [number, number, number];
} {
  const modelUsda = new TextDecoder().decode(files.get('model.usda')!);
  const matMatches = [...modelUsda.matchAll(/matrix4d xformOp:transform = \(\s*((?:\([^)]+\)\s*,?\s*){4})\)/g)];
  const matrices = matMatches.map((m) => parseUsdMatrix(m[1]));
  expect(matrices.length).toBeGreaterThanOrEqual(1);

  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let vertexCount = 0;

  for (const [name, data] of files.entries()) {
    if (!name.startsWith('geometries/') || !name.endsWith('.usda')) continue;
    const geomText = new TextDecoder().decode(data);
    const ptsMatch = geomText.match(/point3f\[\] points = \[([\s\S]*?)\]/);
    if (!ptsMatch) continue;
    for (const pt of ptsMatch[1].matchAll(/\(\s*([-\deE.+]+)\s*,\s*([-\deE.+]+)\s*,\s*([-\deE.+]+)\s*\)/g)) {
      let v: [number, number, number] = [Number(pt[1]), Number(pt[2]), Number(pt[3])];
      // USD applies child-to-parent row-vector transforms: v * M_leaf * ... * M_root
      for (let i = matrices.length - 1; i >= 0; i--) {
        v = mulRowVecMat4(v, matrices[i]);
      }
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis], v[axis]);
        max[axis] = Math.max(max[axis], v[axis]);
      }
      vertexCount++;
    }
  }

  expect(vertexCount).toBeGreaterThan(0);
  return {
    min,
    max,
    center: [
      (min[0] + max[0]) / 2,
      (min[1] + max[1]) / 2,
      (min[2] + max[2]) / 2,
    ],
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
  };
}

describe('SpatialUsdzExporter AR Grounding, Scale & PBR Fidelity', () => {
  it('grounds an off-center underground mesh strictly to minY=0.000 and center=(0,0) for floor AR', async () => {
    // Build a mesh spanning y in [-0.45, +0.35], x in [0.20, 0.90], z in [-0.80, -0.04]
    const geom = new THREE.BoxGeometry(0.7, 0.8, 0.76);
    const mesh = new THREE.Mesh(
      geom,
      new THREE.MeshStandardMaterial({ color: 0x7a462b, roughness: 0.6 })
    );
    mesh.position.set(0.55, -0.05, -0.42); // x=[0.20, 0.90], y=[-0.45, +0.35], z=[-0.80, -0.04]

    // Simulate <model-viewer>'s parent stage/target centering offset
    const fakeMvTarget = new THREE.Group();
    fakeMvTarget.position.set(1.25, -0.6, 0.85);
    const modelRoot = new THREE.Group();
    modelRoot.name = 'LoadedChairModel';
    modelRoot.position.set(0, -0.4, 0); // simulates <model-viewer> internal vertical centering
    modelRoot.add(mesh);
    fakeMvTarget.add(modelRoot);
    fakeMvTarget.updateMatrixWorld(true);

    const exporter = new SpatialUsdzExporter();
    const bytes = await exporter.exportToUint8Array(modelRoot, null, {
      placement: 'floor',
      arScale: 'fixed',
    });

    // Verify live <model-viewer> hierarchy & transforms were 100% untouched/restored
    expect(modelRoot.parent).toBe(fakeMvTarget);
    expect(fakeMvTarget.children[0]).toBe(modelRoot);
    expect(modelRoot.position.y).toBeCloseTo(-0.4, 6);
    expect(fakeMvTarget.position.y).toBeCloseTo(-0.6, 6);

    const files = unzipUsdzFiles(bytes);
    const usda = new TextDecoder().decode(files.get('model.usda')!);

    expect(usda).toContain('metersPerUnit = 1');
    expect(usda).toContain('upAxis = "Y"');
    expect(usda).toContain('token preliminary:anchoring:type = "plane"');
    expect(usda).toContain('token preliminary:planeAnchoring:alignment = "horizontal"');

    const bounds = computeExportedUsdWorldBounds(files);
    expect(bounds.min[1]).toBeCloseTo(0.0, 3); // Feet strictly on floor plane (minY = 0.000 ± 0.001)
    expect(bounds.center[0]).toBeCloseTo(0.0, 3); // Centered on X reticle
    expect(bounds.center[2]).toBeCloseTo(0.0, 3); // Centered on Z reticle
    expect(bounds.size[0]).toBeCloseTo(0.7, 3);
    expect(bounds.size[1]).toBeCloseTo(0.8, 3);
    expect(bounds.size[2]).toBeCloseTo(0.76, 3);
  });

  it('anchors wall-mounted art strictly flush at maxZ=0.000 and centered on (X, Y)=(0, 0)', async () => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, 0.8, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.5 })
    );
    mesh.position.set(0.3, 1.4, -0.5);

    const scene = new THREE.Scene();
    scene.add(mesh);

    const exporter = new SpatialUsdzExporter();
    const bytes = await exporter.exportToUint8Array(scene, null, {
      placement: 'wall',
      arScale: 'fixed',
    });

    const files = unzipUsdzFiles(bytes);
    const usda = new TextDecoder().decode(files.get('model.usda')!);
    expect(usda).toContain('token preliminary:planeAnchoring:alignment = "vertical"');

    const bounds = computeExportedUsdWorldBounds(files);
    expect(bounds.max[2]).toBeCloseTo(0.0, 3); // Back strictly flush on wall
    expect(bounds.center[0]).toBeCloseTo(0.0, 3);
    expect(bounds.center[1]).toBeCloseTo(0.0, 3);
  });

  it('guards against >5x cm/mm unit-scale authoring mistakes while preserving 1:1 metric models', async () => {
    // 1. Erroneous cm-authored chair (84 meters tall instead of 0.84 m)
    const giantChair = new THREE.Mesh(
      new THREE.BoxGeometry(72.5, 84.0, 85.5),
      new THREE.MeshStandardMaterial({ color: 0x886644 })
    );
    const exporter = new SpatialUsdzExporter();
    const fixedBytes = await exporter.exportToUint8Array(giantChair, null, {
      placement: 'floor',
      expectedHeightMeters: 0.84,
    });
    const fixedBounds = computeExportedUsdWorldBounds(unzipUsdzFiles(fixedBytes));
    expect(fixedBounds.size[1]).toBeCloseTo(0.84, 3);
    expect(fixedBounds.size[0]).toBeCloseTo(0.725, 3);
    expect(fixedBounds.min[1]).toBeCloseTo(0.0, 3);

    // 2. Properly authored metric chair (0.80 m tall with expectedHeightMeters=0.84) keeps exact 1:1 scale
    const realChair = new THREE.Mesh(
      new THREE.BoxGeometry(0.74, 0.8, 0.76),
      new THREE.MeshStandardMaterial({ color: 0x886644 })
    );
    const realBytes = await exporter.exportToUint8Array(realChair, null, {
      placement: 'floor',
      expectedHeightMeters: 0.84,
    });
    const realBounds = computeExportedUsdWorldBounds(unzipUsdzFiles(realBytes));
    expect(realBounds.size[1]).toBeCloseTo(0.8, 3);
    expect(realBounds.min[1]).toBeCloseTo(0.0, 3);
  });

  it('ignores hidden helper meshes when computing visible floor grounding bounds', () => {
    const group = new THREE.Group();
    const chair = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.84, 0.75));
    chair.position.set(0, 0.42, 0);
    const hiddenShadowRig = new THREE.Mesh(new THREE.BoxGeometry(4, 0.1, 4));
    hiddenShadowRig.position.set(0, -2.5, 0);
    hiddenShadowRig.visible = false;
    group.add(chair, hiddenShadowRig);

    const box = computeVisibleBoundingBox(group);
    expect(box.min.y).toBeCloseTo(0.0, 4);
    expect(box.max.y).toBeCloseTo(0.84, 4);
  });

  it('preserves UsdUVTexture PBR bindings for normal, roughness, metallic, and occlusion maps', async () => {
    // Provide lightweight OffscreenCanvas / document.createElement('canvas') shim for Node Vitest
    const origOffscreen = (globalThis as Record<string, unknown>).OffscreenCanvas;
    const origDocument = (globalThis as Record<string, unknown>).document;

    class MockCanvas {
      width = 2;
      height = 2;
      getContext() {
        return {
          translate() {},
          scale() {},
          drawImage() {},
        };
      }
      toBlob(cb: (blob: Blob) => void, mime = 'image/png') {
        cb(new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: mime }));
      }
    }

    (globalThis as Record<string, unknown>).OffscreenCanvas = MockCanvas;
    (globalThis as Record<string, unknown>).document = {
      createElement: () => new MockCanvas(),
    };

    try {
      const makeTex = (nonColor = false) => {
        const tex = new THREE.Texture(new MockCanvas() as unknown as HTMLCanvasElement);
        if (nonColor) {
          tex.colorSpace = THREE.NoColorSpace;
        }
        return tex;
      };

      const pbrMat = new THREE.MeshStandardMaterial({
        map: makeTex(false),
        normalMap: makeTex(true),
        roughnessMap: makeTex(true),
        metalnessMap: makeTex(true),
        aoMap: makeTex(true),
        roughness: 1.0,
        metalness: 1.0,
      });

      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.84, 0.85), pbrMat);
      mesh.position.set(0, -0.42, 0);

      const exporter = new SpatialUsdzExporter();
      const opts = buildUsdzExportOptions(mesh, { placement: 'floor' });
      expect(opts.maxTextureSize).toBe(1024);

      const bytes = await exporter.exportToUint8Array(mesh, null, { placement: 'floor' });
      const files = unzipUsdzFiles(bytes);
      const usda = new TextDecoder().decode(files.get('model.usda')!);

      expect(usda).toContain('uniform token info:id = "UsdUVTexture"');
      expect(usda).toContain('inputs:diffuseColor.connect');
      expect(usda).toContain('inputs:normal.connect');
      expect(usda).toContain('inputs:roughness.connect');
      expect(usda).toContain('inputs:metallic.connect');
      expect(usda).toContain('inputs:occlusion.connect');
      expect(usda).toContain('token inputs:sourceColorSpace = "raw"');
    } finally {
      (globalThis as Record<string, unknown>).OffscreenCanvas = origOffscreen;
      (globalThis as Record<string, unknown>).document = origDocument;
    }
  });
});
