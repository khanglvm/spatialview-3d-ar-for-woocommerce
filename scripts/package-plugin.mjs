#!/usr/bin/env node
/**
 * Packages packages/plugin-core/spatialview-3d-ar-for-woocommerce/ into
 * dist/spatialview-3d-ar-for-woocommerce-1.0.0.zip with zero dev files.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PLUGIN_PARENT = path.join(ROOT, 'packages', 'plugin-core');
const PLUGIN_SLUG = 'spatialview-3d-ar-for-woocommerce';
const OUT_DIR = path.join(ROOT, 'dist');
const OUT_ZIP = path.join(OUT_DIR, `${PLUGIN_SLUG}-1.0.0.zip`);

fs.mkdirSync(OUT_DIR, { recursive: true });
if (fs.existsSync(OUT_ZIP)) {
  fs.unlinkSync(OUT_ZIP);
}

execFileSync(
  'zip',
  [
    '-r',
    '-q',
    OUT_ZIP,
    PLUGIN_SLUG,
    '-x',
    '*/.DS_Store',
    '*/node_modules/*',
    '*/.git/*',
    '*.map',
  ],
  { cwd: PLUGIN_PARENT, stdio: 'inherit' }
);

const size = fs.statSync(OUT_ZIP).size;
console.log(`[Package] Created ${OUT_ZIP} (${(size / 1024).toFixed(1)} KB)`);
