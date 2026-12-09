/**
 * Environment and AR capability detection for SpatialView 3D & AR.
 * Distinguishes iOS Safari, Apple-permitted iOS browsers, blocked social WKWebViews,
 * Android WebXR / Scene Viewer, and Desktop browsers.
 */

export type ArEnvironmentTier =
  | 'ios-quicklook'
  | 'ios-wkwebview-blocked'
  | 'android-webxr'
  | 'android-scene-viewer'
  | 'desktop';

export interface EnvInfo {
  tier: ArEnvironmentTier;
  isIos: boolean;
  isAndroid: boolean;
  isSocialWkWebView: boolean;
  socialAppName: string | null;
  supportsQuickLook: boolean;
  supportsWebXrAr: boolean;
  arModes: string;
}

export interface StatefulArParams {
  variationId?: string;
  material?: string;
  autoAr?: boolean;
}

const SOCIAL_WEBVIEW_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/Instagram/i, 'Instagram'],
  [/FBAN|FBAV|FB_IAB/i, 'Facebook'],
  [/TikTok|BytedanceWebview|musical_ly/i, 'TikTok'],
  [/LinkedInApp/i, 'LinkedIn'],
  [/Line\//i, 'LINE'],
  [/MicroMessenger/i, 'WeChat'],
];

const ALLOWED_IOS_BROWSERS = /CriOS\/|EdgiOS\/|FxiOS\/|GSA\/|DuckDuckGo\//i;

export interface DetectInput {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  hasWebkitMessageHandlers?: boolean;
  supportsRelAr?: boolean;
  hasWebXr?: boolean;
}

export function detectArEnvironment(input?: Partial<DetectInput>): EnvInfo {
  const ua =
    input?.userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const platform =
    input?.platform ??
    (typeof navigator !== 'undefined' ? navigator.platform : '');
  const maxTouchPoints =
    input?.maxTouchPoints ??
    (typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0);

  const hasWebkitMessageHandlers =
    input?.hasWebkitMessageHandlers ??
    (typeof window !== 'undefined' &&
      Boolean(
        (window as unknown as { webkit?: { messageHandlers?: unknown } }).webkit
          ?.messageHandlers
      ));

  let supportsRelAr = input?.supportsRelAr;
  if (supportsRelAr === undefined && typeof document !== 'undefined') {
    const a = document.createElement('a');
    supportsRelAr = Boolean(a.relList && a.relList.supports('ar'));
  }

  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (platform === 'MacIntel' && maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);

  let socialAppName: string | null = null;
  for (const [pattern, label] of SOCIAL_WEBVIEW_PATTERNS) {
    if (pattern.test(ua)) {
      socialAppName = label;
      break;
    }
  }

  const isAllowedThirdParty = ALLOWED_IOS_BROWSERS.test(ua);
  const isSafari =
    isIos && /Safari/i.test(ua) && !isAllowedThirdParty && !socialAppName;

  const isSocialWkWebView =
    isIos &&
    (socialAppName !== null ||
      (hasWebkitMessageHandlers && !isSafari && !isAllowedThirdParty));

  const hasWebXr =
    input?.hasWebXr ??
    (typeof navigator !== 'undefined' &&
      Boolean((navigator as Navigator & { xr?: unknown }).xr));

  let tier: ArEnvironmentTier = 'desktop';
  if (isIos) {
    if (isSocialWkWebView) {
      tier = 'ios-wkwebview-blocked';
    } else if (isSafari || isAllowedThirdParty || supportsRelAr) {
      tier = 'ios-quicklook';
    }
  } else if (isAndroid) {
    tier = hasWebXr ? 'android-webxr' : 'android-scene-viewer';
  }

  return {
    tier,
    isIos,
    isAndroid,
    isSocialWkWebView,
    socialAppName,
    supportsQuickLook: tier === 'ios-quicklook',
    supportsWebXrAr: hasWebXr,
    arModes: 'webxr scene-viewer quick-look',
  };
}

export async function probeWebXrImmersiveAr(): Promise<boolean> {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const xr = (
    navigator as Navigator & {
      xr?: { isSessionSupported?: (mode: string) => Promise<boolean> };
    }
  ).xr;
  if (!xr || typeof xr.isSessionSupported !== 'function') {
    return false;
  }
  try {
    return await xr.isSessionSupported('immersive-ar');
  } catch {
    return false;
  }
}

export function buildStatefulArUrl(
  baseUrl: string,
  params: StatefulArParams
): string {
  try {
    const url = new URL(baseUrl);
    if (params.variationId) {
      url.searchParams.set('sv_var', params.variationId);
    } else {
      url.searchParams.delete('sv_var');
    }
    if (params.material) {
      url.searchParams.set('sv_mat', params.material);
    } else {
      url.searchParams.delete('sv_mat');
    }
    if (params.autoAr !== false) {
      url.searchParams.set('sv_ar', '1');
    } else {
      url.searchParams.delete('sv_ar');
    }
    return url.toString();
  } catch {
    return baseUrl;
  }
}

export function parseStatefulArUrl(urlString: string): StatefulArParams {
  try {
    const url = new URL(urlString);
    const variationId = url.searchParams.get('sv_var') || undefined;
    const material = url.searchParams.get('sv_mat') || undefined;
    const autoAr = url.searchParams.get('sv_ar') === '1';
    return { variationId, material, autoAr };
  } catch {
    return {};
  }
}
