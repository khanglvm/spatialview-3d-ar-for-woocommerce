#!/usr/bin/env node
/**
 * 1. Embeds official KHR_materials_variants (Warm Walnut, Slate Charcoal Fabric, Sage Boucle)
 *    into assets/demo-models/modern-lounge-chair.glb.
 * 2. Converts Blender PNG posters to crisp WebP (<= 40 KB) via cwebp and cleans up PNGs.
 * 3. Validates every .glb with Khronos gltf-validator (0 errors, <= 500 KB).
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import validator from 'gltf-validator';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEMO_DIR = path.join(ROOT, 'assets', 'demo-models');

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
  out.writeUInt32LE(0x46546c67, 0); // glTF
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLen, 8);

  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16); // JSON
  jsonBuf.copy(out, 20);

  if (paddedBin.length > 0) {
    const off = 20 + jsonBuf.length;
    out.writeUInt32LE(paddedBin.length, off);
    out.writeUInt32LE(0x004e4942, off + 4); // BIN
    paddedBin.copy(out, off + 8);
  }
  return out;
}

function embedChairMaterialVariants(glbPath) {
  const raw = fs.readFileSync(glbPath);
  const { gltf, binChunk } = parseGlb(raw);

  const frameIdx = gltf.materials.findIndex((m) => m.name === 'ChairFrameWood');
  const fabricIdx = gltf.materials.findIndex((m) => m.name === 'ChairUpholstery');
  if (frameIdx === -1 || fabricIdx === -1) {
    throw new Error(
      `Expected ChairFrameWood and ChairUpholstery materials, found: ${gltf.materials.map((m) => m.name).join(', ')}`
    );
  }

  // Already embedded? Skip duplication cleanly
  if (gltf.extensions?.KHR_materials_variants) {
    return;
  }

  // Reuse existing wood & fabric baseColorTextures with PBR baseColorFactor tinting for crisp variants
  const frameBaseTex = gltf.materials[frameIdx].pbrMetallicRoughness?.baseColorTexture;
  const fabricBaseTex = gltf.materials[fabricIdx].pbrMetallicRoughness?.baseColorTexture;

  // Variant 0: Warm Walnut (existing materials: ChairFrameWood + ChairUpholstery)
  // Variant 1: Slate Charcoal Fabric (smoked ash frame + deep charcoal woven cushion)
  const slateFrameIdx = gltf.materials.length;
  gltf.materials.push({
    name: 'ChairFrameSmokedAsh',
    pbrMetallicRoughness: {
      baseColorFactor: [0.36, 0.36, 0.38, 1.0],
      ...(frameBaseTex ? { baseColorTexture: { ...frameBaseTex } } : {}),
      metallicFactor: 0.0,
      roughnessFactor: 0.48,
    },
  });
  const slateFabricIdx = gltf.materials.length;
  gltf.materials.push({
    name: 'ChairUpholsterySlateCharcoal',
    pbrMetallicRoughness: {
      baseColorFactor: [0.22, 0.25, 0.29, 1.0],
      ...(fabricBaseTex ? { baseColorTexture: { ...fabricBaseTex } } : {}),
      metallicFactor: 0.0,
      roughnessFactor: 0.91,
    },
  });

  // Variant 2: Sage Boucle (pale oak frame + sage green boucle cushion)
  const oakFrameIdx = gltf.materials.length;
  gltf.materials.push({
    name: 'ChairFrameNaturalOak',
    pbrMetallicRoughness: {
      baseColorFactor: [1.0, 0.89, 0.72, 1.0],
      ...(frameBaseTex ? { baseColorTexture: { ...frameBaseTex } } : {}),
      metallicFactor: 0.0,
      roughnessFactor: 0.44,
    },
  });
  const sageFabricIdx = gltf.materials.length;
  gltf.materials.push({
    name: 'ChairUpholsterySageBoucle',
    pbrMetallicRoughness: {
      baseColorFactor: [0.46, 0.56, 0.47, 1.0],
      ...(fabricBaseTex ? { baseColorTexture: { ...fabricBaseTex } } : {}),
      metallicFactor: 0.0,
      roughnessFactor: 0.89,
    },
  });

  gltf.extensionsUsed = Array.from(
    new Set([...(gltf.extensionsUsed || []), 'KHR_materials_variants'])
  );
  gltf.extensions = {
    ...(gltf.extensions || {}),
    KHR_materials_variants: {
      variants: [
        { name: 'Warm Walnut' },
        { name: 'Slate Charcoal Fabric' },
        { name: 'Sage Boucle' },
      ],
    },
  };

  for (const mesh of gltf.meshes || []) {
    for (const prim of mesh.primitives || []) {
      if (prim.material === frameIdx) {
        prim.extensions = {
          ...(prim.extensions || {}),
          KHR_materials_variants: {
            mappings: [
              { material: frameIdx, variants: [0] },
              { material: slateFrameIdx, variants: [1] },
              { material: oakFrameIdx, variants: [2] },
            ],
          },
        };
      } else if (prim.material === fabricIdx) {
        prim.extensions = {
          ...(prim.extensions || {}),
          KHR_materials_variants: {
            mappings: [
              { material: fabricIdx, variants: [0] },
              { material: slateFabricIdx, variants: [1] },
              { material: sageFabricIdx, variants: [2] },
            ],
          },
        };
      }
    }
  }

  const outBuf = buildGlb(gltf, binChunk);
  fs.writeFileSync(glbPath, outBuf);
  console.log(
    `[Variants] Embedded KHR_materials_variants (3 variants) into ${path.basename(glbPath)} (${outBuf.length} bytes)`
  );
}

function convertPostersToWebp() {
  const pngs = fs.readdirSync(DEMO_DIR).filter((f) => f.endsWith('-poster.png'));
  for (const png of pngs) {
    const src = path.join(DEMO_DIR, png);
    const dst = path.join(DEMO_DIR, png.replace(/\.png$/, '.webp'));
    execFileSync('/opt/homebrew/bin/cwebp', ['-q', '82', '-m', '6', src, '-o', dst], {
      stdio: 'pipe',
    });
    const size = fs.statSync(dst).size;
    if (size > 40 * 1024) {
      execFileSync('/opt/homebrew/bin/cwebp', ['-q', '68', '-m', '6', src, '-o', dst], {
        stdio: 'pipe',
      });
    }
    const finalSize = fs.statSync(dst).size;
    fs.unlinkSync(src);
    console.log(
      `[Poster] ${path.basename(dst)}: ${(finalSize / 1024).toFixed(1)} KB (limit 40.0 KB)`
    );
    if (finalSize > 40 * 1024) {
      throw new Error(`Poster ${dst} exceeds 40 KB (${finalSize} bytes)`);
    }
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
    if (numErrors > 0) {
      console.error(JSON.stringify(report.issues.messages, null, 2));
      throw new Error(`glTF validation failed for ${file} with ${numErrors} errors`);
    }
    if (buf.length > 500 * 1024) {
      throw new Error(`GLB ${file} exceeds 500 KB budget (${buf.length} bytes)`);
    }
  }
}

async function main() {
  embedChairMaterialVariants(path.join(DEMO_DIR, 'modern-lounge-chair.glb'));
  convertPostersToWebp();
  await validateAllGlbs();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
