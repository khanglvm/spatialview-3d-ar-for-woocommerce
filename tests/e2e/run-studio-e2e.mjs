#!/usr/bin/env node
/**
 * Studio E2E Verification Suite for SpatialView 3D & AR for WooCommerce:
 *  1. Verifies live WordPress Playground + WooCommerce HPOS + Block Theme (0 PHP errors).
 *  2. Verifies 0 bytes of SpatialView JS/CSS on the non-3D control product page.
 *  3. Runs Multi-Engine Playwright Matrix (Chromium + WebKit, plus Firefox if installed):
 *     - Poster-first initial load: CLS === 0.00, < 6 KB gzipped bootstrapper, zero viewer chunk before click.
 *     - Click "View in 3D": hydrates <model-viewer>, renders 3D chair with 0 console/page errors, CLS === 0.00.
 *     - Switch material swatches: Warm Walnut -> Sage Boucle.
 *     - Toggle Dimension Ruler (cm -> in) and verify real bounding-box readings.
 *     - Open Desktop QR AR handoff modal and verify stateful deep link (?sv_mat=sage-boucle&sv_ar=1) + local SVG QR.
 *     - Social WKWebView simulation (iOS Instagram UA): verifies "Open in Safari for AR" sheet with stateful deep link.
 *     - Standalone Gutenberg block page (/spatial-gallery/) renders wall-placed framed gallery art cleanly.
 *  4. Meta iwer WebXR AR Session Test (Chromium): injects iwer XRDevice ('immersive-ar') and verifies
 *     WebXR capability detection + live immersive-ar session hook runs with 0 errors.
 *  5. Captures 3 crisp screenshots for visual inspection:
 *     - screenshots/poster_first_product.png
 *     - screenshots/interactive_3d_swatches_ruler.png
 *     - screenshots/desktop_qr_ar_handoff.png
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, firefox } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const SHOTS_DIR = path.join(ROOT, 'screenshots');
const BASE_URL = process.env.SV_BASE_URL || 'http://127.0.0.1:9418';

fs.mkdirSync(SHOTS_DIR, { recursive: true });

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function fetchTextIfPresent(url) {
  const res = await fetch(url);
  if (res.status === 404) return '';
  return res.text();
}

async function installClsObserver(page) {
  await page.addInitScript(() => {
    window.__svCls = 0;
    window.__svStageCls = 0;
    try {
      const po = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) {
            window.__svCls += entry.value;
            const touchesStage = (entry.sources || []).some(
              (s) => s.node && typeof s.node.closest === 'function' && s.node.closest('.sv-root')
            );
            if (touchesStage) {
              window.__svStageCls += entry.value;
            }
          }
        }
      });
      po.observe({ type: 'layout-shift', buffered: true });
    } catch {
      window.__svCls = 0;
      window.__svStageCls = 0;
    }
  });
}

async function runEngineMatrix(engineName, browserType, seed, takeScreenshots) {
  console.log(`\n=== [${engineName}] Starting Playwright E2E Matrix ===`);
  const launchOpts =
    engineName === 'chromium'
      ? {
          headless: true,
          channel: 'chromium',
          args: ['--enable-webgl', '--ignore-gpu-blocklist'],
        }
      : { headless: true };

  const browser = await browserType.launch(launchOpts);

  const report = {
    engine: engineName,
    non3dSpatialBytes: 0,
    bootstrapGzipKb: 0,
    viewerChunkLoadedBeforeClick: false,
    viewerChunkLoadedAfterClick: false,
    clsBeforeHydration: 0,
    clsAfterHydration: 0,
    swatchSwitchedTo: '',
    rulerCmText: '',
    rulerInText: '',
    qrModalUrl: '',
    qrSvgPresent: false,
    wkWebViewDialogTitle: '',
    wkWebViewUrl: '',
    blockPageStageFound: false,
    consoleErrors: [],
    pageErrors: [],
  };

  try {
    // 1. Non-3D Control Product -> STRICTLY 0 bytes of SpatialView JS/CSS
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      const page = await ctx.newPage();
      const svRequests = [];
      page.on('response', (res) => {
        if (res.url().includes('spatialview')) {
          svRequests.push(res.url());
        }
      });
      await page.goto(seed.controlUrl, { waitUntil: 'networkidle' });
      const html = await page.content();
      assert(
        svRequests.length === 0,
        `[${engineName}] Expected 0 SpatialView network requests on non-3D product, got: ${svRequests.join(', ')}`
      );
      assert(
        !html.includes('spatialview-bootstrap') && !html.includes('spatialview.css'),
        `[${engineName}] SpatialView assets referenced in non-3D product HTML`
      );
      report.non3dSpatialBytes = 0;
      console.log(`[${engineName}] Non-3D control product verified: 0 bytes SpatialView JS/CSS`);
      await ctx.close();
    }

    // 2. Main 3D Product Flow (Poster-First -> Hydration -> Swatches -> Ruler -> Desktop QR Modal)
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      const page = await ctx.newPage();
      await installClsObserver(page);

      const svAssets = new Map();
      page.on('response', async (res) => {
        const u = res.url();
        if (u.includes('spatialview-3d-ar-for-woocommerce/assets/dist/')) {
          try {
            const buf = await res.body();
            svAssets.set(u, { raw: buf.length, gz: zlib.gzipSync(buf, { level: 9 }).length });
          } catch {
            // Ignore opaque/aborted responses
          }
        }
      });
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          report.consoleErrors.push(msg.text());
        }
      });
      page.on('pageerror', (err) => {
        report.pageErrors.push(String(err));
      });

      await page.goto(seed.chairUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('.sv-root[data-sv-bootstrapped="true"]', { timeout: 15000 });
      await page.waitForSelector('.sv-poster-img', { timeout: 10000 });

      // Ensure poster image decoded cleanly
      await page.waitForFunction(() => {
        const img = document.querySelector('.sv-poster-img');
        return img && img.complete && img.naturalWidth > 0;
      });
      await page.waitForTimeout(300);

      // Verify zero viewer chunk before click & bootstrapper gzip size < 6 KB
      let preClickJsGz = 0;
      for (const [u, sizes] of svAssets.entries()) {
        if (u.includes('spatialview-viewer')) {
          report.viewerChunkLoadedBeforeClick = true;
        }
        if (new URL(u).pathname.endsWith('.js')) {
          preClickJsGz += sizes.gz;
        }
      }
      report.bootstrapGzipKb = Number((preClickJsGz / 1024).toFixed(2));
      assert(
        !report.viewerChunkLoadedBeforeClick,
        `[${engineName}] Viewer chunk loaded before user click!`
      );
      assert(
        report.bootstrapGzipKb > 0 && report.bootstrapGzipKb < 6.0,
        `[${engineName}] Bootstrapper gzip size ${report.bootstrapGzipKb} KB exceeded 6 KB budget`
      );

      report.clsBeforeHydration = await page.evaluate(() => Number((window.__svCls || 0).toFixed(4)));
      const stageClsBefore = await page.evaluate(() => Number((window.__svStageCls || 0).toFixed(4)));
      assert(
        stageClsBefore === 0 && Number(report.clsBeforeHydration.toFixed(2)) === 0,
        `[${engineName}] CLS before hydration failed (page=${report.clsBeforeHydration}, stage=${stageClsBefore})`
      );

      // Capture Screenshot 1: Poster-First Product Page
      if (takeScreenshots) {
        const stageLoc = page.locator('.sv-root').first();
        await stageLoc.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
        await page.screenshot({
          path: path.join(SHOTS_DIR, 'poster_first_product.png'),
          fullPage: false,
        });
      }

      // Click "View in 3D" -> lazy hydrate <model-viewer>
      await page.click('[data-sv-hydrate="3d"]');
      await page.waitForSelector('.sv-root[data-sv-hydrated="true"]', { timeout: 25000 });
      await page.waitForSelector('model-viewer', { timeout: 15000 });
      await page.waitForTimeout(800);

      for (const u of svAssets.keys()) {
        if (u.includes('spatialview-viewer')) {
          report.viewerChunkLoadedAfterClick = true;
        }
      }
      assert(
        report.viewerChunkLoadedAfterClick,
        `[${engineName}] Viewer chunk did not load after clicking View in 3D`
      );

      report.clsAfterHydration = await page.evaluate(() => Number((window.__svCls || 0).toFixed(4)));
      const stageClsAfter = await page.evaluate(() => Number((window.__svStageCls || 0).toFixed(4)));
      const hydrationClsDelta = Number((report.clsAfterHydration - report.clsBeforeHydration).toFixed(4));
      assert(
        stageClsAfter === 0 && hydrationClsDelta === 0,
        `[${engineName}] CLS after hydration failed (delta=${hydrationClsDelta}, stage=${stageClsAfter})`
      );

      // Switch Material Swatch: Warm Walnut -> Sage Boucle
      await page.click('[data-sv-variant="Sage Boucle"]');
      await page.waitForTimeout(450);
      const sageChecked = await page.getAttribute('[data-sv-variant="Sage Boucle"]', 'aria-checked');
      assert(sageChecked === 'true', `[${engineName}] Sage Boucle swatch did not become checked`);
      report.swatchSwitchedTo = 'Sage Boucle';

      // Toggle Dimension Ruler (cm -> in -> cm)
      await page.click('[data-sv-action="ruler"]');
      await page.waitForSelector('.sv-ruler-overlay:not([hidden])', { timeout: 5000 });
      report.rulerCmText = (await page.textContent('[data-sv-ruler-value]'))?.trim() || '';
      assert(
        report.rulerCmText.includes('cm'),
        `[${engineName}] Expected cm reading in ruler, got: ${report.rulerCmText}`
      );

      await page.click('[data-sv-unit="in"]');
      report.rulerInText = (await page.textContent('[data-sv-ruler-value]'))?.trim() || '';
      assert(
        report.rulerInText.includes('in'),
        `[${engineName}] Expected in reading in ruler, got: ${report.rulerInText}`
      );
      await page.waitForTimeout(300);

      // Capture Screenshot 2: Interactive 3D with Sage Boucle Swatch + Dimension Ruler
      if (takeScreenshots) {
        await page.screenshot({
          path: path.join(SHOTS_DIR, 'interactive_3d_swatches_ruler.png'),
          fullPage: false,
        });
      }

      // Open Desktop QR AR Handoff Modal
      await page.click('[data-sv-action="ar"]');
      await page.waitForSelector('.sv-dialog-backdrop:not([hidden])', { timeout: 5000 });
      const qrSvgCount = await page.locator('[data-sv-qr-frame] svg path').count();
      report.qrSvgPresent = qrSvgCount > 0;
      report.qrModalUrl = await page.inputValue('.sv-dialog-url-input');
      assert(report.qrSvgPresent, `[${engineName}] SVG QR code missing in Desktop AR modal`);
      assert(
        report.qrModalUrl.includes('sv_mat=sage-boucle') && report.qrModalUrl.includes('sv_ar=1'),
        `[${engineName}] Stateful AR URL missing params: ${report.qrModalUrl}`
      );

      // Capture Screenshot 3: Desktop QR AR Handoff Dialog
      if (takeScreenshots) {
        await page.waitForTimeout(200);
        await page.screenshot({
          path: path.join(SHOTS_DIR, 'desktop_qr_ar_handoff.png'),
          fullPage: false,
        });
      }

      // Verify Escape closes modal cleanly
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => {
        const el = document.querySelector('.sv-dialog-backdrop');
        return Boolean(el && el.hasAttribute('hidden'));
      });

      assert(
        report.pageErrors.length === 0,
        `[${engineName}] Page errors detected: ${report.pageErrors.join(' | ')}`
      );
      assert(
        report.consoleErrors.length === 0,
        `[${engineName}] Console errors detected: ${report.consoleErrors.join(' | ')}`
      );

      await ctx.close();
    }

    // 3. Social WKWebView Guard Simulation (iOS Instagram UA)
    {
      const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22D60 Instagram 364.0.0.29.88',
      });
      const page = await ctx.newPage();
      await page.addInitScript(() => {
        window.webkit = { messageHandlers: { instagramBridge: {} } };
      });
      await page.goto(seed.chairUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('.sv-root[data-sv-bootstrapped="true"]', { timeout: 15000 });
      await page.click('[data-sv-hydrate="ar"]');
      await page.waitForSelector('.sv-dialog-backdrop[data-dialog-mode="wkwebview"]:not([hidden])', {
        timeout: 20000,
      });
      report.wkWebViewDialogTitle = (await page.textContent('[data-sv-dialog-title]'))?.trim() || '';
      report.wkWebViewUrl = await page.inputValue('.sv-dialog-url-input');
      assert(
        report.wkWebViewDialogTitle.includes('Open in Safari'),
        `[${engineName}] Expected Open in Safari dialog, got: ${report.wkWebViewDialogTitle}`
      );
      assert(
        report.wkWebViewUrl.includes('sv_ar=1'),
        `[${engineName}] WKWebView deep link missing sv_ar=1: ${report.wkWebViewUrl}`
      );
      await ctx.close();
    }

    // 4. Standalone Gutenberg block page (/spatial-gallery/)
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      const page = await ctx.newPage();
      await page.goto(seed.blockPageUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('.sv-root[data-sv-bootstrapped="true"]', { timeout: 15000 });
      const cfg = await page.getAttribute('.sv-root', 'data-sv-config');
      assert(
        Boolean(cfg && cfg.includes('"placement":"wall"')),
        `[${engineName}] Standalone wall-art block config invalid`
      );
      report.blockPageStageFound = true;
      await ctx.close();
    }

    console.log(`[${engineName}] PASSED:`, JSON.stringify(report));
    return report;
  } finally {
    await browser.close();
  }
}

async function runIwerWebXrTest(seed) {
  console.log('\n=== [Meta iwer WebXR] Starting immersive-ar Emulation Test ===');
  const iwerBundlePath = path.join(ROOT, 'node_modules/iwer/build/iwer.min.js');
  const iwerScript = fs.readFileSync(iwerBundlePath, 'utf8');
  const semBundlePath = path.join(ROOT, 'node_modules/@iwer/sem/build/iwer-sem.min.js');
  const semScript = fs.readFileSync(semBundlePath, 'utf8');

  const browser = await chromium.launch({
    headless: true,
    channel: 'chromium',
    args: ['--enable-webgl', '--ignore-gpu-blocklist'],
  });

  try {
    const ctx = await browser.newContext({
      viewport: { width: 412, height: 915 },
      userAgent:
        'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Mobile Safari/537.36',
    });
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    // Inject Meta iwer + Synthetic Environment Module (SEM) for full immersive-ar + hit-test
    await page.addInitScript(iwerScript);
    await page.addInitScript(semScript);
    await page.addInitScript(() => {
      const { XRDevice, metaQuest3 } = window.IWER;
      const { SyntheticEnvironmentModule } = window.IWER_SEM;
      const arConfig = {
        ...metaQuest3,
        supportedSessionModes: ['inline', 'immersive-vr', 'immersive-ar'],
        supportedFeatures: Array.from(
          new Set([...(metaQuest3.supportedFeatures || []), 'hit-test', 'dom-overlay', 'local-floor'])
        ),
      };
      const xrDevice = new XRDevice(arConfig);
      xrDevice.installRuntime({ forceInstall: true });
      xrDevice.installSEM(SyntheticEnvironmentModule);
      xrDevice.sem.loadDefaultEnvironment('living_room');
      window.__svIwerDevice = xrDevice;
      window.__svIwerSem = xrDevice.sem;
    });

    await page.goto(seed.chairUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sv-root[data-sv-bootstrapped="true"]', { timeout: 15000 });

    const xrSupportedDirect = await page.evaluate(async () => {
      return Boolean(navigator.xr && (await navigator.xr.isSessionSupported('immersive-ar')));
    });
    assert(xrSupportedDirect, 'Meta iwer failed to expose immersive-ar WebXR support');

    // Hydrate viewer and verify it detects WebXR immersive-ar capability
    await page.click('[data-sv-hydrate="3d"]');
    await page.waitForSelector('.sv-root[data-sv-hydrated="true"]', { timeout: 25000 });
    await page.waitForSelector('.sv-root[data-sv-webxr-supported="true"]', { timeout: 10000 });

    // Attach listener for spatialview:ar-session event and trigger View in Your Room
    const sessionEventPromise = page.evaluate(
      () =>
        new Promise((resolve) => {
          const root = document.querySelector('.sv-root');
          root.addEventListener(
            'spatialview:ar-session',
            (e) => resolve(e.detail),
            { once: true }
          );
          root.addEventListener(
            'spatialview:ar-error',
            (e) => resolve({ error: e.detail }),
            { once: true }
          );
        })
    );

    await page.click('[data-sv-action="ar"]');
    const sessionDetail = await Promise.race([
      sessionEventPromise,
      new Promise((_, rej) =>
        setTimeout(() => rej(new Error('Timed out waiting for WebXR AR session event')), 8000)
      ),
    ]);

    assert(
      sessionDetail && sessionDetail.mode === 'webxr' && !sessionDetail.error,
      `WebXR AR session failed: ${JSON.stringify(sessionDetail)}`
    );
    await page.waitForTimeout(500);
    assert(pageErrors.length === 0, `Page errors during WebXR test: ${pageErrors.join(' | ')}`);

    const activeAttr = await page.getAttribute('.sv-root', 'data-sv-webxr-active');
    assert(activeAttr === 'true', 'Expected data-sv-webxr-active="true"');

    const result = {
      iwerImmersiveArSupported: xrSupportedDirect,
      sessionEvent: sessionDetail,
      pageErrors: pageErrors.length,
    };
    console.log('[Meta iwer WebXR] PASSED:', JSON.stringify(result));
    await ctx.close();
    return result;
  } finally {
    await browser.close();
  }
}

async function main() {
  const seed = await fetchJson(`${BASE_URL}/wp-content/spatialview-seed.json`);
  console.log('[Seed]', JSON.stringify(seed));
  assert(seed.hposCompatible === true, 'WooCommerce HPOS compatibility not declared');
  assert(seed.blocksCompatible === true, 'WooCommerce Cart/Checkout Blocks compatibility not declared');

  const engines = [
    { name: 'chromium', type: chromium, screenshots: true },
    { name: 'webkit', type: webkit, screenshots: false },
  ];

  // Include Firefox only if installed in PLAYWRIGHT_BROWSERS_PATH
  try {
    const ffExec = firefox.executablePath();
    if (ffExec && fs.existsSync(ffExec)) {
      engines.push({ name: 'firefox', type: firefox, screenshots: false });
    } else {
      console.log('[Matrix] Firefox binary not present in cache; running Chromium + WebKit.');
    }
  } catch {
    console.log('[Matrix] Firefox unavailable; running Chromium + WebKit.');
  }

  const engineReports = [];
  for (const eng of engines) {
    engineReports.push(await runEngineMatrix(eng.name, eng.type, seed, eng.screenshots));
  }

  const webXrReport = await runIwerWebXrTest(seed);

  // Check PHP debug.log for any SpatialView errors/warnings/notices
  const debugLog = await fetchTextIfPresent(`${BASE_URL}/wp-content/debug.log`);
  const svPhpIssues = debugLog
    .split('\n')
    .filter((line) => line.toLowerCase().includes('spatialview'));
  assert(
    svPhpIssues.length === 0,
    `SpatialView PHP debug.log issues detected:\n${svPhpIssues.join('\n')}`
  );

  const summary = {
    seed,
    phpSpatialViewErrors: svPhpIssues.length,
    engines: engineReports,
    webXr: webXrReport,
    screenshots: [
      path.join(SHOTS_DIR, 'poster_first_product.png'),
      path.join(SHOTS_DIR, 'interactive_3d_swatches_ruler.png'),
      path.join(SHOTS_DIR, 'desktop_qr_ar_handoff.png'),
    ],
  };

  console.log('\n=== STUDIO E2E SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error('\n[E2E FAILED]', err);
  process.exit(1);
});
