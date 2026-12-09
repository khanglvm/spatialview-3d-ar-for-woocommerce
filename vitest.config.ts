import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      three: path.resolve(__dirname, 'packages/engine/node_modules/three'),
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
  },
});
