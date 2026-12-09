#!/usr/bin/env node
/**
 * Runs PHP security unit tests for ModelUploadValidator inside @php-wasm/node (PHP 8.3).
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// Resolve @php-wasm/node through @wp-playground/cli's dependency graph
const require = createRequire(import.meta.url);
const cliEntry = require.resolve('@wp-playground/cli');
const cliRequire = createRequire(cliEntry);
const { loadNodeRuntime } = cliRequire('@php-wasm/node');
const { PHP } = cliRequire('@php-wasm/universal');

async function main() {
  const runtimeId = await loadNodeRuntime('8.3', {
    emscriptenOptions: { processId: 1 },
  });
  const php = new PHP(runtimeId);

  php.mkdir('/plugin/src/Security');
  php.mkdir('/demo');

  const validatorPhp = fs.readFileSync(
    path.join(
      ROOT,
      'packages/plugin-core/spatialview-3d-ar-for-woocommerce/src/Security/ModelUploadValidator.php'
    )
  );
  php.writeFile('/plugin/src/Security/ModelUploadValidator.php', validatorPhp);

  for (const glb of ['modern-lounge-chair.glb', 'framed-gallery-art.glb']) {
    php.writeFile(`/demo/${glb}`, fs.readFileSync(path.join(ROOT, 'assets/demo-models', glb)));
  }

  const testCode = fs.readFileSync(
    path.join(ROOT, 'tests/unit/test-upload-validator.php'),
    'utf8'
  );
  const response = await php.run({ code: testCode });
  console.log(response.text);
  if (response.errors) {
    console.error('PHP stderr:', response.errors);
  }
  if (response.exitCode !== 0) {
    process.exit(response.exitCode);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
