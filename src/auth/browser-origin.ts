import type { AppConfig } from '../infra/config.ts';
import { verifyCsrfOrigin } from './session.ts';

type OriginConfig = Pick<AppConfig, 'APP_PUBLIC_ORIGIN' | 'AUTH_ADDITIONAL_PUBLIC_ORIGINS'>;

export function additionalBrowserOrigins(config: OriginConfig): string[] {
  return config.AUTH_ADDITIONAL_PUBLIC_ORIGINS?.split(',').filter(Boolean) ?? [];
}

/**
 * Additional origins are selected by the incoming Host, not by Origin, Referer,
 * query parameters, or X-Forwarded-Host. The ingress must preserve the public Host.
 */
export function resolveBrowserAuthOrigin(request: Request, config: OriginConfig): string | null {
  const primary = new URL(config.APP_PUBLIC_ORIGIN).origin;
  const additional = additionalBrowserOrigins(config);
  if (!additional.length) return primary;
  const host = (request.headers.get('host') ?? new URL(request.url).host).toLowerCase();
  for (const origin of [primary, ...additional]) {
    const expected = new URL(origin);
    const defaultPort = expected.protocol === 'https:' ? ':443' : ':80';
    if (host === expected.host || (!expected.port && host === expected.host + defaultPort)) {
      return expected.origin;
    }
  }
  return null;
}

export function verifyBrowserCsrfOrigin(request: Request, config: OriginConfig): boolean {
  const origin = resolveBrowserAuthOrigin(request, config);
  return origin !== null && verifyCsrfOrigin(request, origin);
}

export function additionalOidcCallback(config: OriginConfig, origin: string): string | undefined {
  return additionalBrowserOrigins(config).includes(origin) ? `${origin}/auth/callback` : undefined;
}
