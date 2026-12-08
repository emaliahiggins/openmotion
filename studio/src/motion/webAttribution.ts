import {
  ATTRIBUTION_KEYS,
  extractAttributionFromSearchParams,
  hasExternalAttribution,
  parseOdAttrCookieValue,
  resolveEffectiveAttributionSource,
  sanitizeBrowserAttribution,
  sanitizeLandingPath,
  sanitizeReferringDomain,
  type BrowserAttribution,
} from '../../../tracking/attribution.ts';

export const WEB_ATTRIBUTION_SESSION_KEY = 'om_web_attribution_v1';
export const WEB_ATTRIBUTION_PERSIST_KEY = 'om_web_attribution_persist_v1';
export const OD_ATTR_COOKIE_NAME = 'od_attr';
const ATTRIBUTION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30-day attribution window
const ATTRIBUTION_TTL_SEC = 30 * 24 * 60 * 60;

function readRawCookie(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  for (const part of document.cookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === name) {
      return part.slice(idx + 1).trim();
    }
  }
  return null;
}

function writeFirstTouchOdAttrCookie(attr: BrowserAttribution): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  // First-touch write-once: never overwrite an existing od_attr cookie set by open-design.ai or a prior visit.
  if (readRawCookie(OD_ATTR_COOKIE_NAME)) return;
  if (!hasExternalAttribution(attr)) return;

  const compact: Record<string, string> = {};
  if (attr.utm_source) compact.s = attr.utm_source;
  if (attr.utm_medium) compact.m = attr.utm_medium;
  if (attr.utm_campaign) compact.c = attr.utm_campaign;
  if (attr.utm_content) compact.ct = attr.utm_content;
  if (attr.utm_term) compact.tm = attr.utm_term;
  if (attr.landing_path) compact.lp = attr.landing_path;
  if (attr.referring_domain) compact.ref = attr.referring_domain;
  for (const key of ATTRIBUTION_KEYS) {
    if (
      key === 'utm_source' ||
      key === 'utm_medium' ||
      key === 'utm_campaign' ||
      key === 'utm_content' ||
      key === 'utm_term'
    ) {
      continue;
    }
    const val = attr[key];
    if (val) compact[key] = val;
  }

  const encoded = encodeURIComponent(JSON.stringify(compact));
  if (encoded.length > 3600) return;

  const host = window.location.hostname.toLowerCase();
  const domainPart = host === 'open-design.ai' || host.endsWith('.open-design.ai')
    ? '; Domain=.open-design.ai'
    : '';
  const securePart = window.location.protocol === 'https:' ? '; Secure' : '';
  try {
    document.cookie = `${OD_ATTR_COOKIE_NAME}=${encoded}; Path=/; Max-Age=${ATTRIBUTION_TTL_SEC}; SameSite=Lax${domainPart}${securePart}`;
  } catch {
    // Ignore cookie write failures in restricted frames.
  }
}

function readLocalDurableAttribution(ownHost?: string): BrowserAttribution {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(WEB_ATTRIBUTION_PERSIST_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { expiresAt?: unknown; data?: unknown };
    if (typeof parsed.expiresAt === 'number' && parsed.expiresAt <= Date.now()) {
      window.localStorage.removeItem(WEB_ATTRIBUTION_PERSIST_KEY);
      return {};
    }
    return sanitizeBrowserAttribution(parsed.data, ownHost) ?? {};
  } catch {
    return {};
  }
}

function readSessionAttribution(ownHost?: string): BrowserAttribution {
  if (typeof window === 'undefined' || !window.sessionStorage) return {};
  try {
    const raw = window.sessionStorage.getItem(WEB_ATTRIBUTION_SESSION_KEY);
    if (!raw) return {};
    return sanitizeBrowserAttribution(JSON.parse(raw), ownHost) ?? {};
  } catch {
    return {};
  }
}

function readOdAttrCookieAttribution(ownHost?: string): BrowserAttribution {
  const raw = readRawCookie(OD_ATTR_COOKIE_NAME);
  if (!raw) return {};
  return parseOdAttrCookieValue(raw, ownHost);
}

/**
 * Captures all 21 standard UTM / Ad ClickID / GA4 linker params + external `document.referrer`
 * + `landing_path` into sessionStorage, 30-day localStorage, and first-touch `od_attr` cookie.
 * Safe to call repeatedly across SPA navigation; never discards persisted first-touch attribution.
 */
export function captureWebAttributionFromWindow(searchOverride?: string): BrowserAttribution {
  if (typeof window === 'undefined') return {};
  const ownHost = window.location.hostname;
  const fromCookie = readOdAttrCookieAttribution(ownHost);
  const fromDurable = readLocalDurableAttribution(ownHost);
  const fromSession = readSessionAttribution(ownHost);

  const searchParams = new URLSearchParams(searchOverride ?? window.location.search);
  const fromUrl = extractAttributionFromSearchParams(searchParams);
  const liveReferrer =
    typeof document !== 'undefined' ? sanitizeReferringDomain(document.referrer, ownHost) : undefined;
  const currentPath = sanitizeLandingPath(window.location.pathname || '/');

  const merged: BrowserAttribution = {
    ...fromCookie,
    ...fromDurable,
    ...fromSession,
    ...fromUrl,
  };

  if (!merged.referring_domain && liveReferrer) {
    merged.referring_domain = liveReferrer;
  }
  if (!merged.landing_path && (hasExternalAttribution(merged) || Object.keys(fromUrl).length > 0)) {
    merged.landing_path = currentPath;
  } else if (!merged.landing_path && currentPath) {
    merged.landing_path = currentPath;
  }

  const hasNewSignal =
    Object.keys(fromUrl).length > 0 ||
    Boolean(liveReferrer && !fromSession.referring_domain && !fromDurable.referring_domain);

  if (hasNewSignal || Object.keys(merged).length > 0) {
    try {
      window.sessionStorage?.setItem(WEB_ATTRIBUTION_SESSION_KEY, JSON.stringify(merged));
    } catch {
      // Ignore storage quota or private-browsing failures.
    }
    if (hasNewSignal || hasExternalAttribution(merged)) {
      try {
        window.localStorage?.setItem(
          WEB_ATTRIBUTION_PERSIST_KEY,
          JSON.stringify({ expiresAt: Date.now() + ATTRIBUTION_TTL_MS, data: merged }),
        );
      } catch {
        // Ignore storage failures.
      }
      writeFirstTouchOdAttrCookie(merged);
    }
  }

  return merged;
}

/**
 * Returns sanitized attribution ready for browser tracking batches and auth/checkout handoffs.
 */
export function getWebAttribution(): BrowserAttribution | undefined {
  if (typeof window === 'undefined') return undefined;
  const merged = captureWebAttributionFromWindow();
  return Object.keys(merged).length > 0 ? merged : undefined;
}

/**
 * Appends all 21 persisted attribution params onto a `URLSearchParams` instance without
 * clobbering existing explicit parameters. When `includeFallback` is true and no external
 * UTM/ClickID/referrer exists, injects `utm_source=openmotion_web` + `utm_medium=satellite`
 * so AMR & Stripe credit apps.open-design.ai instead of falling into Direct.
 */
export function appendWebAttributionParams(
  params: URLSearchParams,
  options?: { includeFallback?: boolean; attribution?: BrowserAttribution | null },
): void {
  const attr = options?.attribution ?? getWebAttribution();
  if (attr) {
    for (const key of ATTRIBUTION_KEYS) {
      const val = attr[key];
      if (val && !params.has(key)) {
        params.set(key, val);
      }
    }
    if (!params.has('utm_source')) {
      const resolved = resolveEffectiveAttributionSource(attr, options?.includeFallback ? 'openmotion_web' : null);
      if (resolved.utmSource) params.set('utm_source', resolved.utmSource);
      if (resolved.utmMedium && !params.has('utm_medium')) {
        params.set('utm_medium', resolved.utmMedium);
      }
    }
  } else if (options?.includeFallback && !params.has('utm_source')) {
    params.set('utm_source', 'openmotion_web');
    if (!params.has('utm_medium')) {
      params.set('utm_medium', 'satellite');
    }
  }
}

export function resetWebAttributionForTests(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.removeItem(WEB_ATTRIBUTION_SESSION_KEY);
    window.localStorage?.removeItem(WEB_ATTRIBUTION_PERSIST_KEY);
  } catch {
    // ignore
  }
}
