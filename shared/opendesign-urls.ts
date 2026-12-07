export const DEFAULT_OPENDESIGN_ORIGIN = "https://open-design.ai";
export const DEFAULT_OPENDESIGN_CONSOLE_URL = `${DEFAULT_OPENDESIGN_ORIGIN}/cloud`;
export const DEFAULT_OPENDESIGN_PRICING_URL = `${DEFAULT_OPENDESIGN_ORIGIN}/pricing`;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname);
}

function normalizeHostname(raw: string): string {
  return raw.trim().toLowerCase().replace(/\.$/, "");
}

function isIpLiteral(hostname: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":");
}

export function parseSafeHttpUrl(raw?: string | null): URL | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function normalizeStaticPlayOrigin(raw: string | undefined | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const parsed = new URL(trimmed);
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && isLoopbackHost(parsed.hostname))
  ) {
    throw new Error(
      `GAME_PLAY_PUBLIC_ORIGIN must use https (or loopback http for local dev): ${trimmed}`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new Error("GAME_PLAY_PUBLIC_ORIGIN must not contain credentials");
  }
  if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error(
      `GAME_PLAY_PUBLIC_ORIGIN must be an origin without path, query, or hash: ${trimmed}`,
    );
  }
  return parsed.origin;
}

export function assertDistinctCookielessPlayOrigin(
  playOrigin: string,
  appOrigin?: string | null,
): URL {
  const normalizedPlay = normalizeStaticPlayOrigin(playOrigin);
  if (!normalizedPlay) throw new Error("Missing static playable origin");
  const playUrl = new URL(normalizedPlay);
  if (!appOrigin?.trim()) return playUrl;

  const appUrl = new URL(appOrigin.trim());
  const playHost = normalizeHostname(playUrl.hostname);
  const appHost = normalizeHostname(appUrl.hostname);
  if (isLoopbackHost(playHost) && isLoopbackHost(appHost)) {
    if (playUrl.origin === appUrl.origin) {
      throw new Error(
        `Static playable origin (${playUrl.origin}) must differ from APP_PUBLIC_ORIGIN (${appUrl.origin})`,
      );
    }
    return playUrl;
  }
  if (playHost === appHost) {
    throw new Error(
      `Static playable host (${playHost}) must be distinct from APP_PUBLIC_ORIGIN host (${appHost}) to guarantee zero main-site cookies`,
    );
  }
  if (playHost.endsWith(`.${appHost}`) || appHost.endsWith(`.${playHost}`)) {
    throw new Error(
      `Static playable host (${playHost}) and APP_PUBLIC_ORIGIN (${appHost}) must not be parent or child domains because parent-domain cookies would leak`,
    );
  }
  return playUrl;
}

/**
 * Derive the matching OpenDesign site origin from the current OpenMotion host when no explicit
 * console/pricing override is configured:
 * - `openmotion.<base-domain>` / `*.openmotion.<base-domain>` (multi-label base domain) -> `https://open-design.<base-domain>`
 * - `*.open-design.<base-domain>` (multi-label base domain) -> `https://open-design.<base-domain>`
 * - `staging.open-design.ai` / `*.staging.open-design.ai` -> `https://staging.open-design.ai`
 * - `open-design.ai` / `*.open-design.ai` -> `https://open-design.ai`
 * - Loopback, IP literals, single-label or unrelated hosts -> `https://open-design.ai`
 */
export function deriveOpenDesignOriginFromHostname(hostname?: string | null): string {
  if (!hostname) return DEFAULT_OPENDESIGN_ORIGIN;
  const host = normalizeHostname(hostname);
  if (!host || isLoopbackHost(host) || isIpLiteral(host)) {
    return DEFAULT_OPENDESIGN_ORIGIN;
  }

  if (host === "staging.open-design.ai" || host.endsWith(".staging.open-design.ai")) {
    return "https://staging.open-design.ai";
  }
  if (host === "open-design.ai" || host.endsWith(".open-design.ai")) {
    return DEFAULT_OPENDESIGN_ORIGIN;
  }

  const openDesignDomainMatch = host.match(/^(?:.+\.)?open-design\.([^.]+\..+)$/);
  if (openDesignDomainMatch) {
    return `https://open-design.${openDesignDomainMatch[1]}`;
  }

  const openMotionDomainMatch = host.match(/^(?:.+\.)?openmotion\.([^.]+\..+)$/);
  if (openMotionDomainMatch) {
    return `https://open-design.${openMotionDomainMatch[1]}`;
  }

  return DEFAULT_OPENDESIGN_ORIGIN;
}

export function deriveOpenDesignConsoleUrlFromOrigin(originOrUrl?: string | null): string {
  const parsed = parseSafeHttpUrl(originOrUrl);
  if (!parsed) return DEFAULT_OPENDESIGN_CONSOLE_URL;
  return `${deriveOpenDesignOriginFromHostname(parsed.hostname)}/cloud`;
}

export function deriveOpenDesignPricingOrigin(
  options: {
    pricingUrl?: string | null;
    consoleUrl?: string | null;
    currentOrigin?: string | null;
  } = {},
): string {
  const pricing = parseSafeHttpUrl(options.pricingUrl);
  if (pricing) return pricing.origin;
  const consoleBase = parseSafeHttpUrl(options.consoleUrl);
  if (consoleBase) return consoleBase.origin;
  const current = parseSafeHttpUrl(options.currentOrigin);
  if (current) return deriveOpenDesignOriginFromHostname(current.hostname);
  return DEFAULT_OPENDESIGN_ORIGIN;
}
