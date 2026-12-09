# SpatialView 3D & AR for WooCommerce

SpatialView adds interactive 3D models and true-scale mobile AR to WooCommerce product pages and WordPress blocks without adding scripts to non-3D pages. Merchants upload a `.glb` model and a WebP poster, and shoppers inspect finish variants, measure real-world dimensions, and open AR in iOS Quick Look, Android WebXR, Google Scene Viewer, or a local QR code modal on desktop.

## Try the live demo

- 62-second launch film (YouTube): https://youtu.be/T5LrcCOngbQ
- Live HTTPS product demo: https://demo.khangle.dev/product/modern-lounge-chair/
- Studio store: https://store.khangle.dev

Or open a pre-seeded WordPress and WooCommerce store in your browser with one click:

[Launch SpatialView in WordPress Playground](https://playground.wordpress.net/?blueprint-url=https://raw.githubusercontent.com/khanglvm/spatialview-3d-ar-for-woocommerce/main/blueprints/woo-block-hpos-public.json)

The blueprint installs WooCommerce with High-Performance Order Storage (HPOS) enabled, activates SpatialView 1.0.0, and creates three products plus a standalone block page:

- `/product/modern-lounge-chair/` renders a Blender-authored lounge chair with three live glTF material variants (`Warm Walnut`, `Slate Charcoal Fabric`, `Sage Boucle`), a `cm`/`in` dimension ruler, and floor AR placement.
- `/product/framed-gallery-art/` demonstrates vertical wall AR placement for a framed gallery print (`50 x 70 cm`).
- `/product/linen-throw-blanket/` is a control product with no 3D model so you can confirm zero SpatialView assets load in the browser network panel.
- `/spatial-gallery/` shows the standalone `spatialview/model-viewer` Gutenberg block on a standard WordPress page.

## Screenshots

### Desktop storefront

| Poster-first product load | Live 3D swatches and ruler | Local SVG QR handoff |
| --- | --- | --- |
| ![Poster-first product page](screenshots/poster_first_product.png) | ![Interactive 3D viewer with Sage Boucle swatch and dimension ruler](screenshots/interactive_3d_swatches_ruler.png) | ![Desktop QR AR handoff modal](screenshots/desktop_qr_ar_handoff.png) |

### iPhone 18 Pro (iOS 27.2 Simulator, Mobile Safari)

| Poster-first stage | 3D hydration, Sage Boucle, and ruler | Native iOS Quick Look AR handoff |
| --- | --- | --- |
| ![iOS 27.2 Mobile Safari poster stage](screenshots/ios_sim_poster.png) | ![iOS 27.2 Mobile Safari 3D stage with Sage Boucle and ruler](screenshots/ios_sim_3d_swatches.png) | ![iOS 27.2 Mobile Safari native View in AR prompt](screenshots/ios_sim_ar_handoff.png) |

## Verified metrics

All measurements below come from the v1.0.0 build tested against WordPress Playground (PHP 8.3, WordPress 7.2, WooCommerce 11.3.1 with HPOS enabled), Playwright (Chromium and WebKit), Meta `iwer`, PHP unit checks, and iPhone 18 Pro running iOS 27.2 Simulator Mobile Safari.

| Check | Result |
| --- | --- |
| Non-3D control product payload | `0 B` of SpatialView JS and CSS |
| Pre-click bootstrapper size | `1.82 KB` gzipped (viewer chunk deferred until interaction) |
| Cumulative Layout Shift (CLS) | `0.00` before and after 3D hydration |
| Binary upload security suite | `12/12` passed (`.glb` magic bytes, length, URI checks; `.usdz` `CM_STORE` archive and path traversal checks) |
| Frontend engine unit tests | `9/9` passed (environment detection, QR matrix, live USDZ export) |
| Meta `iwer` WebXR AR check | Passed (`immersive-ar` detected, `webxr` session started, `0` page errors) |
| iOS 27.2 Simulator Mobile Safari | Poster render, WebGL2 3D hydration, `Sage Boucle` variant swap, `69.4 x 82.5 x 70.4 cm` ruler, and live `SpatialUsdzExporter` handoff to native `View in AR?` and `QLPreviewControllerView` |
| PHP debug log during E2E | `0` SpatialView errors or notices |

## Install on WooCommerce

Requirements: WordPress 6.7 or newer, WooCommerce 9.0 or newer, and PHP 7.4 or newer.

1. Download `spatialview-3d-ar-for-woocommerce-1.0.0.zip` from the [v1.0.0 GitHub Release](https://github.com/khanglvm/spatialview-3d-ar-for-woocommerce/releases/tag/v1.0.0).
2. In WordPress admin, open Plugins, select Add New, choose Upload Plugin, and install the ZIP archive.
3. Activate SpatialView 3D & AR for WooCommerce.
4. Edit a WooCommerce product, open the 3D & AR tab in the Product Data panel, attach a `.glb` model and a WebP poster image, configure optional material swatches and placement (`floor` or `wall`), and save.
5. Visit the product page. You should see the poster image inside a fixed aspect-ratio stage with `View in 3D` and `View in Your Room` buttons.

To place a 3D viewer on any post or page outside WooCommerce, insert the `SpatialView 3D & AR Viewer` Gutenberg block (`spatialview/model-viewer`).

## How it works

SpatialView splits asset loading into three stages so product pages stay fast until a shopper interacts with the model.

1. `ConditionalEnqueuer` checks `_sv_has_3d` product metadata, `spatialview/model-viewer` block presence, and shortcode usage. Pages that do not use 3D enqueue nothing.
2. On 3D pages, WordPress loads the stylesheet (`spatialview.css`) and a `1.82 KB` gzipped ES module bootstrapper (`spatialview-bootstrap.js`). The container reserves its aspect ratio immediately to keep CLS at `0.00`.
3. When a shopper taps `View in 3D` or `View in Your Room` (or lands with `?sv_ar=1`), the bootstrapper dynamically imports `spatialview-viewer.js` (`@google/model-viewer`). On iOS Safari, tapping `View in Your Room` after a swatch change imports `spatialview-usdz.js` (`SpatialUsdzExporter`), extracts the active glTF model root (excluding contact-shadow helper meshes), wires Three.js `WebGLTextureUtils` for KTX2 texture decompression, sets horizontal or vertical plane anchoring, and hands the generated `.usdz` blob to iOS AR Quick Look.

When a shopper opens a product link inside an iOS social in-app browser (`WKWebView` such as Instagram, TikTok, Facebook, or LinkedIn), `env-detect.ts` intercepts the AR action and displays an `Open in Safari for AR` sheet carrying the active finish and variation query parameters (`sv_mat`, `sv_var`, `sv_ar=1`). On desktop browsers, the same stateful URL renders inside a local SVG QR code dialog with zero external API requests.

## Build from source

Prerequisites: Node.js 22+, pnpm 10+, and PHP 8.x (for the binary upload security suite).

```bash
pnpm install
pnpm build
pnpm test:unit
node scripts/run-php-security-tests.mjs
pnpm package:plugin
```

`pnpm build` compiles `packages/engine` with Vite 8 and copies the production bundles into `packages/plugin-core/spatialview-3d-ar-for-woocommerce/assets/dist/`. `pnpm package:plugin` writes the installable WordPress archive to `dist/spatialview-3d-ar-for-woocommerce-1.0.0.zip`.

To run the local WordPress Playground E2E suite:

```bash
npx @wp-playground/cli server \
  --port=9418 \
  --blueprint=blueprints/woo-block-hpos.json \
  --mount=packages/plugin-core/spatialview-3d-ar-for-woocommerce:/wordpress/wp-content/plugins/spatialview-3d-ar-for-woocommerce \
  --mount=assets/demo-models:/wordpress/wp-content/uploads/spatialview-demo
```

In a second terminal, run:

```bash
node tests/e2e/run-studio-e2e.mjs
```

## License

GPL-3.0-or-later. See [GNU General Public License v3.0](https://www.gnu.org/licenses/gpl-3.0.html).
