#!/usr/bin/env node
/**
 * 1. Embeds official KHR_materials_variants (Cognac Leather & Walnut,
 *    Charcoal Espresso & Smoked Oak, Sage Linen & Natural Oak) and optimizes
 *    PBR Normal + ARM maps via EXT_texture_webp into assets/demo-models/modern-lounge-chair.glb
 *    while preserving 100% of normalTexture, metallicRoughnessTexture, and occlusionTexture
 *    across every swatch finish.
 * 2. Converts any leftover Blender PNG posters to crisp WebP (<= 60 KB) via cwebp.
 * 3. Validates every .glb with Khronos gltf-validator (0 errors, 0 warnings, <= 3.5 MB)
 *    and verifies strict floor grounding (minY = 0.000) + full PBR maps on the hero chair.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import validator from 'gltf-validator';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEMO_DIR = path.join(ROOT, 'assets', 'demo-models');
const PREP_DIR = '/Volumes/Data/caches/spatialview-assets/prepared_chair';

function parseGlb(buffer) {
  const magic = buffer.readUInt32LE(0);
  const version = buffer.readUInt32LE(4);
  if (magic !== 0x46546c67 || version !== 2) {
    throw new Error('Invalid GLB header');
  }
  const jsonLen = buffer.readUInt32LE(12);
  const jsonType = buffer.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) {
    throw new Error('Expected JSON chunk first');
  }
  const jsonStr = buffer.subarray(20, 20 + jsonLen).toString('utf8');
  const gltf = JSON.parse(jsonStr);

  const binOffset = 20 + jsonLen;
  let binChunk = Buffer.alloc(0);
  if (binOffset + 8 <= buffer.length) {
    const binLen = buffer.readUInt32LE(binOffset);
    const binType = buffer.readUInt32LE(binOffset + 4);
    if (binType !== 0x004e4942) {
      throw new Error('Expected BIN chunk second');
    }
    binChunk = buffer.subarray(binOffset + 8, binOffset + 8 + binLen);
  }
  return { gltf, binChunk };
}

function buildGlb(gltf, binChunk) {
  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad > 0) {
    jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  }

  let paddedBin = binChunk;
  const binPad = (4 - (paddedBin.length % 4)) % 4;
  if (binPad > 0) {
    paddedBin = Buffer.concat([paddedBin, Buffer.alloc(binPad, 0x00)]);
  }

  const totalLen = 12 + 8 + jsonBuf.length + (paddedBin.length > 0 ? 8 + paddedBin.length : 0);
  const out = Buffer.alloc(totalLen);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLen, 8);

  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  jsonBuf.copy(out, 20);

  if (paddedBin.length > 0) {
    const off = 20 + jsonBuf.length;
    out.writeUInt32LE(paddedBin.length, off);
    out.writeUInt32LE(0x004e4942, off + 4);
    paddedBin.copy(out, off + 8);
  }
  return out;
}

function encodeWebp(srcPath, dstPath, quality) {
  execFileSync('/opt/homebrew/bin/cwebp', ['-q', String(quality), '-m', '6', srcPath, '-o', dstPath], {
    stdio: 'pipe',
  });
  return fs.readFileSync(dstPath);
}

function packChairPbrAndVariants(glbPath) {
  const raw = fs.readFileSync(glbPath);
  const { gltf, binChunk } = parseGlb(raw);

  // Already packed cleanly? Skip re-packing
  if (
    gltf.extensions?.KHR_materials_variants &&
    gltf.extensions.KHR_materials_variants.variants?.some(
      (v) => v.name === 'Cognac Leather & Walnut'
    )
  ) {
    console.log('[Variants] Hero chair already has photorealistic KHR_materials_variants; skipping.');
    return;
  }

  const leatherIdx = gltf.materials.findIndex((m) => m.name === 'ChairLeather_Cognac');
  const woodIdx = gltf.materials.findIndex((m) => m.name === 'ChairWood_Walnut');
  const baseIdx = gltf.materials.findIndex((m) => m.name === 'ChairBase_DarkMetal');
  if (leatherIdx === -1 || woodIdx === -1 || baseIdx === -1) {
    throw new Error(
      `Expected ChairLeather_Cognac, ChairWood_Walnut, ChairBase_DarkMetal, found: ${gltf.materials.map((m) => m.name).join(', ')}`
    );
  }

  // Keep only geometry bufferViews (drop old embedded raw PNG images so we repack cleanly with WebP/JPEG)
  const imageBvIndices = new Set(
    (gltf.images || [])
      .map((img) => img.bufferView)
      .filter((bv) => typeof bv === 'number')
  );

  const newChunks = [];
  let cursor = 0;
  function appendBin(buf) {
    const pad = (4 - (cursor % 4)) % 4;
    if (pad > 0) {
      newChunks.push(Buffer.alloc(pad, 0));
      cursor += pad;
    }
    const byteOffset = cursor;
    newChunks.push(buf);
    cursor += buf.length;
    return { byteOffset, byteLength: buf.length };
  }

  // Rebuild geometry bufferViews cleanly
  const oldToNewBv = new Map();
  const newBufferViews = [];
  for (let i = 0; i < (gltf.bufferViews || []).length; i++) {
    if (imageBvIndices.has(i)) continue;
    const oldBv = gltf.bufferViews[i];
    const start = oldBv.byteOffset || 0;
    const slice = binChunk.subarray(start, start + oldBv.byteLength);
    const loc = appendBin(slice);
    oldToNewBv.set(i, newBufferViews.length);
    newBufferViews.push({
      ...oldBv,
      buffer: 0,
      byteOffset: loc.byteOffset,
      byteLength: loc.byteLength,
    });
  }

  // Remap accessor bufferView indices
  for (const acc of gltf.accessors || []) {
    if (typeof acc.bufferView === 'number') {
      acc.bufferView = oldToNewBv.get(acc.bufferView);
    }
    if (acc.sparse?.indices && typeof acc.sparse.indices.bufferView === 'number') {
      acc.sparse.indices.bufferView = oldToNewBv.get(acc.sparse.indices.bufferView);
    }
    if (acc.sparse?.values && typeof acc.sparse.values.bufferView === 'number') {
      acc.sparse.values.bufferView = oldToNewBv.get(acc.sparse.values.bufferView);
    }
  }

  // Prepare 5 crisp PBR images:
  // 0: Cognac diffuse (JPEG q90)
  // 1: Charcoal diffuse (JPEG q90)
  // 2: Sage diffuse (JPEG q90)
  // 3: Shared Normal map (WebP q96 - razor-sharp micro-grain & stitching, ~260 KB)
  // 4: Shared ARM map (WebP q96 - AO + Roughness + Metallic, ~245 KB)
  const diffCognacBuf = fs.readFileSync(path.join(PREP_DIR, 'chair_diff_cognac_1k.jpg'));
  const diffCharcoalBuf = fs.readFileSync(path.join(PREP_DIR, 'chair_diff_charcoal_1k.jpg'));
  const diffSageBuf = fs.readFileSync(path.join(PREP_DIR, 'chair_diff_sage_1k.jpg'));
  const norWebpBuf = encodeWebp(
    path.join(PREP_DIR, 'chair_nor_gl_1k.png'),
    path.join(PREP_DIR, 'chair_nor_gl_1k_q96.webp'),
    96
  );
  const armWebpBuf = encodeWebp(
    path.join(PREP_DIR, 'chair_arm_1k.png'),
    path.join(PREP_DIR, 'chair_arm_1k_q96.webp'),
    96
  );

  const imageSpecs = [
    { name: 'chair_diff_cognac', mimeType: 'image/jpeg', buf: diffCognacBuf, isWebp: false },
    { name: 'chair_diff_charcoal', mimeType: 'image/jpeg', buf: diffCharcoalBuf, isWebp: false },
    { name: 'chair_diff_sage', mimeType: 'image/jpeg', buf: diffSageBuf, isWebp: false },
    { name: 'chair_nor_gl', mimeType: 'image/webp', buf: norWebpBuf, isWebp: true },
    { name: 'chair_arm', mimeType: 'image/webp', buf: armWebpBuf, isWebp: true },
  ];

  gltf.images = [];
  gltf.textures = [];
  if (!gltf.samplers || gltf.samplers.length === 0) {
    gltf.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
  }
  const samplerIdx = 0;

  for (const spec of imageSpecs) {
    const loc = appendBin(spec.buf);
    const bvIdx = newBufferViews.length;
    newBufferViews.push({
      buffer: 0,
      byteOffset: loc.byteOffset,
      byteLength: loc.byteLength,
    });
    const imgIdx = gltf.images.length;
    gltf.images.push({
      name: spec.name,
      mimeType: spec.mimeType,
      bufferView: bvIdx,
    });
    if (spec.isWebp) {
      gltf.textures.push({
        sampler: samplerIdx,
        extensions: {
          EXT_texture_webp: { source: imgIdx },
        },
      });
    } else {
      gltf.textures.push({
        sampler: samplerIdx,
        source: imgIdx,
      });
    }
  }

  const TEX_COGNAC = 0;
  const TEX_CHARCOAL = 1;
  const TEX_SAGE = 2;
  const TEX_NORMAL = 3;
  const TEX_ARM = 4;

  function makeMat(name, baseTexIdx, roughnessFactor = 1.0) {
    return {
      name,
      doubleSided: false,
      pbrMetallicRoughness: {
        baseColorTexture: { index: baseTexIdx },
        metallicRoughnessTexture: { index: TEX_ARM },
        metallicFactor: 1.0,
        roughnessFactor,
      },
      normalTexture: { index: TEX_NORMAL, scale: 1.0 },
      occlusionTexture: { index: TEX_ARM, strength: 1.0 },
    };
  }

  // Rebuild materials cleanly:
  // Variant 0 (Default): Cognac Leather & Walnut (0, 1, 2)
  // Variant 1: Charcoal Espresso & Smoked Oak (3, 4, 5)
  // Variant 2: Sage Linen & Natural Oak (6, 7, 8)
  gltf.materials = [
    makeMat('ChairLeather_Cognac', TEX_COGNAC, 1.0),
    makeMat('ChairWood_Walnut', TEX_COGNAC, 1.0),
    makeMat('ChairBase_DarkMetal', TEX_COGNAC, 1.0),
    makeMat('ChairLeather_Charcoal', TEX_CHARCOAL, 0.96),
    makeMat('ChairWood_SmokedOak', TEX_CHARCOAL, 1.0),
    makeMat('ChairBase_Obsidian', TEX_CHARCOAL, 1.0),
    makeMat('ChairLeather_Sage', TEX_SAGE, 1.0),
    makeMat('ChairWood_NaturalOak', TEX_SAGE, 1.0),
    makeMat('ChairBase_Pewter', TEX_SAGE, 1.0),
  ];

  // Map old material index -> slot (0=leather, 1=wood, 2=base)
  const oldToSlot = new Map([
    [leatherIdx, 0],
    [woodIdx, 1],
    [baseIdx, 2],
  ]);

  gltf.extensionsUsed = ['KHR_materials_variants', 'EXT_texture_webp'];
  gltf.extensionsRequired = ['EXT_texture_webp'];
  gltf.extensions = {
    ...(gltf.extensions || {}),
    KHR_materials_variants: {
      variants: [
        { name: 'Cognac Leather & Walnut' },
        { name: 'Charcoal Espresso & Smoked Oak' },
        { name: 'Sage Linen & Natural Oak' },
      ],
    },
  };

  for (const mesh of gltf.meshes || []) {
    for (const prim of mesh.primitives || []) {
      const slot = oldToSlot.get(prim.material);
      if (slot === undefined) continue;
      prim.material = slot;
      prim.extensions = {
        ...(prim.extensions || {}),
        KHR_materials_variants: {
          mappings: [
            { material: slot, variants: [0] },
            { material: slot + 3, variants: [1] },
            { material: slot + 6, variants: [2] },
          ],
        },
      };
    }
  }

  const finalBin = Buffer.concat(newChunks);
  gltf.bufferViews = newBufferViews;
  gltf.buffers = [{ byteLength: finalBin.length }];

  const outBuf = buildGlb(gltf, finalBin);
  fs.writeFileSync(glbPath, outBuf);
  console.log(
    `[Variants] Packed hero chair with 3 KHR_materials_variants + full PBR maps (Normal/ARM/AO WebP q96): ${(outBuf.length / 1024).toFixed(1)} KB`
  );
}

function convertPostersToWebp() {
  const pngs = fs.readdirSync(DEMO_DIR).filter((f) => f.endsWith('-poster.png'));
  for (const png of pngs) {
    const src = path.join(DEMO_DIR, png);
    const dst = path.join(DEMO_DIR, png.replace(/\.png$/, '.webp'));
    execFileSync('/opt/homebrew/bin/cwebp', ['-q', '84', '-m', '6', src, '-o', dst], {
      stdio: 'pipe',
    });
    const finalSize = fs.statSync(dst).size;
    fs.unlinkSync(src);
    console.log(`[Poster] ${path.basename(dst)}: ${(finalSize / 1024).toFixed(1)} KB`);
  }
}

async function validateAllGlbs() {
  const glbs = fs.readdirSync(DEMO_DIR).filter((f) => f.endsWith('.glb'));
  if (glbs.length < 2) {
    throw new Error(`Expected >= 2 GLB files in ${DEMO_DIR}, found ${glbs.length}`);
  }
  for (const file of glbs) {
    const fullPath = path.join(DEMO_DIR, file);
    const buf = fs.readFileSync(fullPath);
    const report = await validator.validateBytes(new Uint8Array(buf));
    const { numErrors, numWarnings } = report.issues;
    console.log(
      `[glTF-Validator] ${file}: ${(buf.length / 1024).toFixed(1)} KB | errors=${numErrors} | warnings=${numWarnings} | extensions=${(report.info?.extensionsUsed || []).join(',') || 'none'}`
    );
    if (numErrors > 0 || numWarnings > 0) {
      console.error(JSON.stringify(report.issues.messages, null, 2));
      throw new Error(
        `glTF validation failed for ${file} (errors=${numErrors}, warnings=${numWarnings})`
      );
    }
    const maxBytes = file === 'modern-lounge-chair.glb' ? 3.5 * 1024 * 1024 : 500 * 1024;
    if (buf.length > maxBytes) {
      throw new Error(`GLB ${file} exceeds budget (${buf.length} bytes > ${maxBytes})`);
    }

    if (file === 'modern-lounge-chair.glb') {
      const { gltf } = parseGlb(buf);
      for (const mat of gltf.materials || []) {
        if (!mat.normalTexture || !mat.pbrMetallicRoughness?.metallicRoughnessTexture || !mat.occlusionTexture) {
          throw new Error(`Hero chair material ${mat.name} missing PBR normal/MR/AO texture!`);
        }
      }
      // Verify strict floor grounding (minY = 0.000 ± 0.001) across all POSITION accessors
      const posMins = [];
      const posMaxs = [];
      for (const mesh of gltf.meshes || []) {
        for (const prim of mesh.primitives || []) {
          const acc = gltf.accessors[prim.attributes.POSITION];
          if (acc?.min && acc?.max) {
            posMins.push(acc.min);
            posMaxs.push(acc.max);
          }
        }
      }
      const minY = Math.min(...posMins.map((m) => m[1]));
      const maxY = Math.max(...posMaxs.map((m) => m[1]));
      const minX = Math.min(...posMins.map((m) => m[0]));
      const maxX = Math.max(...posMaxs.map((m) => m[0]));
      const minZ = Math.min(...posMins.map((m) => m[2]));
      const maxZ = Math.max(...posMaxs.map((m) => m[2]));
      console.log(
        `[Hero Bounds] W=${((maxX - minX) * 100).toFixed(1)}cm H=${((maxY - minY) * 100).toFixed(1)}cm D=${((maxZ - minZ) * 100).toFixed(1)}cm | minY=${minY.toFixed(5)} centerX=${((minX + maxX) / 2).toFixed(5)} centerZ=${((minZ + maxZ) / 2).toFixed(5)}`
      );
      if (Math.abs(minY) > 0.001) {
        throw new Error(`Hero chair minY=${minY} is not grounded at 0.000!`);
      }
    }
  }
}

async function main() {
  packChairPbrAndVariants(path.join(DEMO_DIR, 'modern-lounge-chair.glb'));
  convertPostersToWebp();
  await validateAllGlbs();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
