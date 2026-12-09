import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  buildStatefulArUrl,
  detectArEnvironment,
  parseStatefulArUrl,
} from '../../packages/engine/src/env-detect';
import { generateQrMatrix, renderQrSvg } from '../../packages/engine/src/qr';
import {
  buildUsdzExportOptions,
  sceneHasTiledUvTransforms,
  SpatialUsdzExporter,
} from '../../packages/engine/src/usdz-exporter';

describe('env-detect', () => {
  it('classifies iOS Safari as ios-quicklook', () => {
    const info = detectArEnvironment({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1',
      hasWebkitMessageHandlers: false,
      supportsRelAr: true,
    });
    expect(info.tier).toBe('ios-quicklook');
    expect(info.isSocialWkWebView).toBe(false);
    expect(info.supportsQuickLook).toBe(true);
  });

  it('classifies iOS Instagram, TikTok, Facebook, LinkedIn WKWebViews as blocked', () => {
    const socialUas = [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22C152 Instagram 361.0.0.29.88',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22C152 BytedanceWebview/d8a21c6',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22C152 [FBAN/FBIOS;FBAV/492.0]',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22C152 LinkedInApp',
    ];
    for (const ua of socialUas) {
      const info = detectArEnvironment({
        userAgent: ua,
        hasWebkitMessageHandlers: true,
        supportsRelAr: true, // simulates false positive in model-viewer
      });
      expect(info.tier).toBe('ios-wkwebview-blocked');
      expect(info.isSocialWkWebView).toBe(true);
      expect(info.supportsQuickLook).toBe(false);
    }
  });

  it('classifies iOS Chrome (CriOS) as ios-quicklook', () => {
    const info = detectArEnvironment({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/132.0.6834.78 Mobile/15E148 Safari/604.1',
      hasWebkitMessageHandlers: true,
      supportsRelAr: true,
    });
    expect(info.tier).toBe('ios-quicklook');
    expect(info.isSocialWkWebView).toBe(false);
  });

  it('classifies Android WebXR vs Scene Viewer and Desktop', () => {
    const androidXr = detectArEnvironment({
      userAgent:
        'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/133.0.0.0 Mobile Safari/537.36',
      hasWebXr: true,
    });
    expect(androidXr.tier).toBe('android-webxr');
    expect(androidXr.arModes).toBe('webxr scene-viewer quick-look');

    const desktop = detectArEnvironment({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/133.0.0.0 Safari/537.36',
      hasWebXr: false,
    });
    expect(desktop.tier).toBe('desktop');
  });

  it('round-trips stateful AR URLs cleanly', () => {
    const url = buildStatefulArUrl('https://store.example/product/lounge-chair/?ref=catalog', {
      variationId: '42',
      material: 'sage-boucle',
      autoAr: true,
    });
    expect(url).toContain('ref=catalog');
    expect(url).toContain('sv_var=42');
    expect(url).toContain('sv_mat=sage-boucle');
    expect(url).toContain('sv_ar=1');

    const parsed = parseStatefulArUrl(url);
    expect(parsed).toEqual({
      variationId: '42',
      material: 'sage-boucle',
      autoAr: true,
    });
  });
});

describe('qr generator', () => {
  it('generates valid SVG QR matrix for stateful product URLs', () => {
    const url = 'https://store.example/product/modern-lounge-chair/?sv_mat=sage-boucle&sv_ar=1';
    const matrix = generateQrMatrix(url);
    expect(matrix.size).toBeGreaterThanOrEqual(29);
    expect(matrix.modules.length).toBe(matrix.size * matrix.size);
    // Top-left finder pattern center (3,3) must be dark
    expect(matrix.modules[3 * matrix.size + 3]).toBe(1);

    const svg = renderQrSvg(url);
    expect(svg).toContain('<svg ');
    expect(svg).toContain('role="img"');
    expect(svg).toContain('<path fill="#111827"');
  });
});

describe('SpatialUsdzExporter', () => {
  it('detects tiled UVs and builds vertical wall anchoring options', () => {
    const tex = new THREE.Texture();
    tex.repeat.set(2, 2);
    const mat = new THREE.MeshStandardMaterial({ map: tex });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.7, 0.03), mat);
    const scene = new THREE.Scene();
    scene.add(mesh);

    expect(sceneHasTiledUvTransforms(scene)).toBe(true);

    const wallOpts = buildUsdzExportOptions(scene, { placement: 'wall' });
    expect(wallOpts.includeAnchoringProperties).toBe(true);
    expect(wallOpts.ar.planeAnchoring.alignment).toBe('vertical');
    expect(wallOpts.quickLookCompatible).toBe(true);
    expect(wallOpts.maxTextureSize).toBe(2048);

    const floorOpts = buildUsdzExportOptions(scene, { placement: 'floor' });
    expect(floorOpts.ar.planeAnchoring.alignment).toBe('horizontal');
    expect(floorOpts.maxTextureSize).toBe(1024);
  });

  it('switches from static USDZ to dynamic export once sceneDirty is marked', () => {
    const exporter = new SpatialUsdzExporter();
    expect(exporter.shouldUseStaticUsdz('https://store.example/chair.usdz')).toBe(true);
    expect(exporter.shouldUseStaticUsdz(undefined)).toBe(false);

    exporter.markSceneDirty();
    expect(exporter.isSceneDirty()).toBe(true);
    expect(exporter.shouldUseStaticUsdz('https://store.example/chair.usdz')).toBe(false);
  });

  it('exports a live Three.js mesh to valid uncompressed USDZ bytes with vertical anchoring', async () => {
    const scene = new THREE.Scene();
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.7, 0.03),
      new THREE.MeshStandardMaterial({ color: 0xc4a57b, roughness: 0.5 })
    );
    scene.add(mesh);

    const exporter = new SpatialUsdzExporter();
    const bytes = await exporter.exportToUint8Array(scene, null, {
      placement: 'wall',
      quickLookCompatible: true,
    });
    // Must start with ZIP local file header magic PK\x03\x04
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);
    // Compression method at offset 8..9 must be 0 (CM_STORE)
    expect(bytes[8]).toBe(0);
    expect(bytes[9]).toBe(0);

    const ascii = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    expect(ascii).toContain('#usda 1.0');
    expect(ascii).toContain('vertical');
  });
});
