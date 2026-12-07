import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { MOTION_RUNTIME_CONFIG_ROUTE } from "../../../shared/spa-routes.ts";

const { values } = parseArgs({
  options: {
    studio: { type: "string" },
    project: { type: "string" },
    playwright: { type: "string" },
    browser: { type: "string", multiple: true },
  },
});
assert(
  values.studio && values.project && values.playwright,
  "Pass --studio <Motion mount URL>, --project <ID>, and --playwright <@playwright/test/index.mjs>",
);

const studio = new URL(values.studio);
const editor = new URL(
  studio.pathname.replace(/\/$/, "") + `/editor/${encodeURIComponent(values.project)}`,
  studio,
);
const { expect, chromium, firefox, webkit } = await import(
  pathToFileURL(resolve(values.playwright)).href
);
const engines = { chromium, firefox, webkit };
for (const name of values.browser ?? ["firefox", "webkit", "chromium"]) {
  assert(Object.hasOwn(engines, name), `Unknown browser ${name}`);
  test(`${name} plays and pauses the isolated editor preview`, async () => {
    const browser = await engines[name].launch();
    try {
      const page = await browser.newPage({
        locale: "en-US",
        viewport: { width: 1440, height: 960 },
      });
      const config = await page.request.get(new URL(MOTION_RUNTIME_CONFIG_ROUTE, studio).href);
      assert(config.ok(), `Motion runtime configuration returned HTTP ${config.status()}`);
      const { previewOrigin } = await config.json();
      assert(
        previewOrigin && previewOrigin !== studio.origin,
        "The stack must have a distinct preview origin",
      );
      await page.addInitScript((origin) => {
        if (window !== window.top) return;
        window.addEventListener("message", (event) => {
          if (
            event.origin !== origin ||
            event.data?.source !== "openmotion-preview-bridge" ||
            event.data.type !== "timeline-state" ||
            !Number.isFinite(event.data.duration) ||
            event.data.duration <= 0
          )
            return;
          const frame = [...document.querySelectorAll("iframe")].find(
            (element) => element.contentWindow === event.source,
          );
          if (!frame || new URL(frame.src).searchParams.has("capture")) return;
          const { currentTime, isPlaying, duration } = event.data;
          window.previewPlaybackState = { currentTime, isPlaying, duration };
        });
      }, previewOrigin);

      const [previewDocument] = await Promise.all([
        page.waitForResponse((response) => {
          const url = new URL(response.url());
          return (
            response.request().isNavigationRequest() &&
            url.origin === previewOrigin &&
            url.pathname.endsWith("/preview") &&
            !url.searchParams.has("capture") &&
            response.ok()
          );
        }),
        page.goto(editor.href, { waitUntil: "domcontentloaded" }),
      ]);
      assert.match(previewDocument.headers()["cache-control"] ?? "", /\bno-transform\b/);
      const play = page.locator('[data-studio-control="playback"]');
      const state = () => page.evaluate(() => window.previewPlaybackState);
      await expect
        .poll(state, { timeout: 30_000 })
        .toMatchObject({ duration: expect.any(Number), isPlaying: false });
      await expect(play).toBeEnabled();
      const startTime = (await state()).currentTime;
      await play.click();
      await expect(play).toHaveAccessibleName("Pause");
      await expect
        .poll(async () => {
          const playback = await state();
          return playback?.isPlaying && playback.currentTime > startTime;
        })
        .toBe(true);
      const playingTime = (await state()).currentTime;
      await play.click();
      await expect(play).toHaveAccessibleName("Play");
      await expect
        .poll(async () => {
          const playback = await state();
          return playback?.isPlaying === false && playback.currentTime >= playingTime;
        })
        .toBe(true);
    } finally {
      await browser.close();
    }
  });
}
