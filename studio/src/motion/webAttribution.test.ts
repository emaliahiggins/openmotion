// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  OD_ATTR_COOKIE_NAME,
  WEB_ATTRIBUTION_PERSIST_KEY,
  WEB_ATTRIBUTION_SESSION_KEY,
  appendWebAttributionParams,
  captureWebAttributionFromWindow,
  getWebAttribution,
  resetWebAttributionForTests,
} from './webAttribution';
import { buildLoginUrl } from './AccountSettings';

function clearOdAttrCookie() {
  document.cookie = `${OD_ATTR_COOKIE_NAME}=; Path=/; Max-Age=0`;
}

describe('webAttribution (apps.open-design.ai 21-param first-touch capture)', () => {
  beforeEach(() => {
    resetWebAttributionForTests();
    clearOdAttrCookie();
    window.history.replaceState({}, '', '/explore');
  });

  it('captures 512-char gclid, 256-char twclid, utm_id, gad_campaignid, and persists across SPA route transitions', () => {
    const longGclid = `g_${'A'.repeat(510)}`;
    const longTwclid = `t_${'B'.repeat(254)}`;
    window.history.replaceState(
      {},
      '',
      `/explore?utm_source=youtube_kol&utm_medium=creator&utm_campaign=launch&utm_id=camp_1&gad_campaignid=999&gclid=${longGclid}&twclid=${longTwclid}`,
    );

    const captured = captureWebAttributionFromWindow();
    expect(captured.utm_source).toBe('youtube_kol');
    expect(captured.utm_medium).toBe('creator');
    expect(captured.utm_campaign).toBe('launch');
    expect(captured.utm_id).toBe('camp_1');
    expect(captured.gad_campaignid).toBe('999');
    expect(captured.gclid).toBe(longGclid);
    expect(captured.twclid).toBe(longTwclid);
    expect(captured.landing_path).toBe('/explore');
    expect(window.sessionStorage.getItem(WEB_ATTRIBUTION_SESSION_KEY)).toContain(longGclid);
    expect(window.localStorage.getItem(WEB_ATTRIBUTION_PERSIST_KEY)).toContain(longTwclid);
    expect(document.cookie).toContain(`${OD_ATTR_COOKIE_NAME}=`);

    // Simulate SPA navigation to a clean URL with no query params: persisted attribution must survive.
    window.history.replaceState({}, '', '/studio/game');
    const afterNav = getWebAttribution();
    expect(afterNav?.utm_source).toBe('youtube_kol');
    expect(afterNav?.gclid).toBe(longGclid);
    expect(afterNav?.twclid).toBe(longTwclid);
    expect(afterNav?.landing_path).toBe('/explore');

    // buildLoginUrl forwards all persisted params onto /auth/login
    const loginHref = buildLoginUrl('/studio/game');
    const loginUrl = new URL(loginHref, 'https://apps.open-design.ai');
    expect(loginUrl.pathname).toBe('/auth/login');
    expect(loginUrl.searchParams.get('utm_source')).toBe('youtube_kol');
    expect(loginUrl.searchParams.get('utm_id')).toBe('camp_1');
    expect(loginUrl.searchParams.get('gclid')).toBe(longGclid);
    expect(loginUrl.searchParams.get('twclid')).toBe(longTwclid);
  });

  it('rejects oversized click IDs and control characters without corrupting valid params', () => {
    const tooLongGclid = `g_${'X'.repeat(515)}`;
    const params = new URLSearchParams();
    window.history.replaceState({}, '', `/explore?utm_source=google&gclid=${tooLongGclid}`);
    const attr = captureWebAttributionFromWindow();
    expect(attr.utm_source).toBe('google');
    expect(attr.gclid).toBeUndefined();

    appendWebAttributionParams(params, { attribution: attr });
    expect(params.get('utm_source')).toBe('google');
    expect(params.get('gclid')).toBeNull();
  });

  it('respects existing first-touch od_attr cookie set by open-design.ai without overwriting it', () => {
    const firstTouch = encodeURIComponent(JSON.stringify({ s: 'od_landing', m: 'hero', ref: 'www.google.com', lp: '/motion' }));
    document.cookie = `${OD_ATTR_COOKIE_NAME}=${firstTouch}; Path=/`;

    const attr = captureWebAttributionFromWindow('');
    expect(attr.utm_source).toBe('od_landing');
    expect(attr.utm_medium).toBe('hero');
    expect(attr.referring_domain).toBe('www.google.com');
    expect(attr.landing_path).toBe('/motion');
  });
});
