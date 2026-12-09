#!/usr/bin/env node
/**
 * Copies built @spatialview/engine dist artifacts into the WordPress plugin assets/dist/.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'packages', 'engine', 'dist');
const DST = path.join(
  ROOT,
  'packages',
  'plugin-core',
  'spatialview-3d-ar-for-woocommerce',
  'assets',
  'dist'
);

if (!fs.existsSync(SRC)) {
  throw new Error(`Engine dist not found at ${SRC}. Run pnpm run build:engine first.`);
}

fs.rmSync(DST, { recursive: true, force: true });
fs.mkdirSync(DST, { recursive: true });
fs.cpSync(SRC, DST, { recursive: true });

console.log(`[Sync] Copied ${SRC} -> ${DST}`);
