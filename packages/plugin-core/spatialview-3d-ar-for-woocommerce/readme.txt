=== SpatialView 3D & AR for WooCommerce ===
Contributors: khanglvm
Tags: woocommerce, 3d, ar, augmented reality, 3d viewer
Requires at least: 6.7
Tested up to: 7.2
Requires PHP: 7.4
Stable tag: 1.0.0
License: GPL-3.0-or-later
License URI: https://www.gnu.org/licenses/gpl-3.0.html

Poster-first 3D model viewer and mobile AR for WooCommerce products and WordPress blocks with zero bytes loaded on non-3D pages.

== Description ==

SpatialView 3D & AR for WooCommerce adds interactive 3D models and true-scale mobile augmented reality (iOS AR Quick Look, Android WebXR, Google Scene Viewer, and Desktop QR handoff) without harming Core Web Vitals.

= Included capabilities =

* **Zero overhead on non-3D pages:** Loads 0 bytes of JavaScript and CSS on posts, pages, and products without an attached 3D model.
* **Poster-first hydration (CLS = 0.00):** Reserves an exact aspect-ratio container with a lightweight WebP poster and a compact bootstrapper under 6 KB gzipped. The heavy 3D viewer chunk loads only when a shopper taps "View in 3D" or "View in Your Room".
* **Live PBR swatches and dimension ruler:** Switch glTF material variants (`KHR_materials_variants`) and inspect real-world bounding-box dimensions in `cm` or `in`.
* **KTX2-safe live iOS USDZ export:** Wires Three.js `WebGLTextureUtils` before USDZ export, enforces vertical wall anchoring when wall placement is selected, and switches automatically from static `.usdz` to live scene export when a shopper swaps finishes.
* **Social in-app browser guard:** Detects blocked iOS `WKWebView` containers (Instagram, TikTok, Facebook, LinkedIn) and presents an "Open in Safari for AR" sheet preserving the active material and variation parameters.
* **Desktop-to-mobile QR handoff:** Generates local SVG QR codes in the browser with zero external API calls.
* **Strict binary upload security:** Validates `.glb` magic bytes, declared length, and self-contained JSON chunks (rejecting external URIs and active data URIs), and validates `.usdz` uncompressed `CM_STORE` archives with `PXR-USDC` or `#usda 1.0` headers.
* **WooCommerce HPOS and Block Themes:** Declares compatibility with WooCommerce High-Performance Order Storage (`custom_order_tables`) and `cart_checkout_blocks`, integrating cleanly with both Block Product Galleries and Classic themes plus the standalone `spatialview/model-viewer` Gutenberg block.

= Source Code and Build Instructions =

The compiled frontend JavaScript and CSS bundles in `assets/dist/` are built from human-readable TypeScript and CSS source code publicly available at [GitHub](https://github.com/khanglvm/spatialview-3d-ar-for-woocommerce) (`packages/engine/src/`). To reproduce the production build from source:

`pnpm install && pnpm build`

Bundled third-party libraries (all GPL-3.0-compatible, self-hosted with zero external CDN requests): Three.js (MIT), Google Model Viewer (Apache-2.0), Draco (Apache-2.0), and Basis Universal (Apache-2.0).

== Installation ==

1. Upload the `spatialview-3d-ar-for-woocommerce` folder to `/wp-content/plugins/` or install the ZIP via Plugins > Add New.
2. Activate the plugin in WordPress.
3. Edit any WooCommerce product, open the **3D & AR** product data tab, attach a `.glb` model and WebP poster, and save.
4. Or insert the **SpatialView 3D & AR Viewer** block on any WordPress page or post.

== Frequently Asked Questions ==

= Does this plugin slow down pages that do not have 3D models? =
No. `ConditionalEnqueuer` checks `_sv_has_3d` product metadata, block usage, and shortcode usage before enqueuing assets. Pages without 3D models load 0 bytes of SpatialView scripts or stylesheets.

= Are external services used to generate QR codes or convert USDZ files? =
No. Both SVG QR generation and runtime USDZ conversion run entirely inside the shopper's browser with zero external API calls.

== Screenshots ==

1. WooCommerce product page showing interactive 3D lounge chair with live PBR finish swatches, dimension ruler, and View in Your Room trigger.
2. Mobile Safari storefront experience on iPhone with responsive 3D finish switching, cm and in ruler toggle, and iOS AR Quick Look launch.
3. Desktop local SVG QR handoff modal encoding the shopper's active finish for instant phone camera scanning with zero external API calls.

== Changelog ==

= 1.0.0 =
* Initial studio release with poster-first bootstrapper, lazy `<model-viewer>` hydration, KTX2-safe `SpatialUsdzExporter`, social `WKWebView` guard, local SVG QR handoff, binary upload validator, WooCommerce HPOS/Block Gallery bridge, and `spatialview/model-viewer` block.
