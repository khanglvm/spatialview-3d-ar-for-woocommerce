import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: './',
  plugins: [
    {
      name: 'strip-upstream-emoji',
      renderChunk(code) {
        if (!code.includes('\u{1F635}')) return null;
        return { code: code.replaceAll('\u{1F635}', 'WebGL unavailable'), map: null };
      },
    },
  ],
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    minify: true,
    modulePreload: false,
    cssCodeSplit: false,
    rollupOptions: {
      preserveEntrySignatures: 'exports-only',
      input: {
        'spatialview-bootstrap': path.resolve(__dirname, 'src/bootstrap.ts'),
        'spatialview-viewer': path.resolve(__dirname, 'src/viewer.ts'),
        'spatialview-usdz': path.resolve(__dirname, 'src/usdz-exporter.ts'),
      },
      output: {
        format: 'es',
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: (assetInfo) => {
          if (assetInfo.names?.some((n) => n.endsWith('.css'))) {
            return 'spatialview.css';
          }
          return 'assets/[name][extname]';
        },
      },
    },
  },
});
