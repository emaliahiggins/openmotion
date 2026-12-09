import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { launchStudioChrome } from "./chrome-executable.mjs";

const server = await createServer({
  configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
  server: { host: "127.0.0.1", port: 0 },
});
let browser;
try {
  await server.listen();
  ({ browser } = await launchStudioChrome());
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const fixture = await server.transformIndexHtml(
    "/motion/explore",
    `<!doctype html><html lang="en" data-theme="dark"><body style="margin:0">
    <div id="slot" style="height:100dvh;width:100%"></div>
    <script type="module">
      import "/design-system/tokens.css";
      import "/src/styles/standalone.css";
      import { mount } from "/src/motion/App.tsx";
      window.motion = mount(document.querySelector("#slot"), {
        basePath: "/motion", locale: "en", bridge: {}, env: { mode: "web", features: { diskless: true } },
      });
    </script></body></html>`,
  );

  async function verify(width, height, outcome, theme) {
    const page = await browser.newPage();
    try {
      await page.setViewport({ width, height });
      await page.setRequestInterception(true);
      const { promise: hold, resolve: release } = Promise.withResolvers();
      page.on("request", async (request) => {
        const url = new URL(request.url());
        if (url.origin !== origin || request.method() !== "GET") return request.abort();
        if (request.isNavigationRequest() && url.pathname === "/motion/explore") {
          return request.respond({
            contentType: "text/html",
            body: fixture.replace('data-theme="dark"', `data-theme="${theme}"`),
          });
        }
        if (url.pathname === "/src/game/ExploreFableSpotlight.tsx") {
          await hold;
          if (outcome === "error") return request.abort();
        }
        if (outcome === "empty" && url.pathname === "/src/game/fableCollection.ts" && !url.search) {
          return request.respond({
            contentType: "text/javascript",
            body: `export * from "/src/game/fableCollection.ts?actual";
              export function getFableCollectionGames() { return []; }`,
          });
        }
        if (url.pathname.endsWith("/template-catalog")) {
          return request.respond({
            contentType: "application/json",
            body: JSON.stringify({ items: [], next: null, total: 0, catalogReady: true }),
          });
        }
        if (/^\/(?:api|auth|motion-api)(?:\/|$)/.test(url.pathname)) {
          return request.respond({ contentType: "application/json", status: 401, body: "{}" });
        }
        return request.continue();
      });
      await page.goto(`${origin}/motion/explore`);
      await page.waitForSelector('[data-fable-status="loading"]');
      const measure = () =>
        page.evaluate(() => {
          const fable = document.querySelector(".om-fable-explore");
          const highlights = document.querySelector('[aria-labelledby="explore-highlights"]');
          const scroll = document.querySelector(".om-explore").scrollTop;
          return {
            height: fable.getBoundingClientRect().height,
            highlightsTop: highlights.getBoundingClientRect().top + scroll,
            cards: [...fable.querySelectorAll(".om-story-item")].map((el) => {
              const { width, height } = el.getBoundingClientRect();
              return { width, height };
            }),
          };
        });
      await page.evaluate(() => {
        document.querySelector(".om-fable-explore").scrollIntoView({ block: "start" });
      });
      await page.evaluate(() => document.fonts.ready);
      const loading = await measure();
      release();
      await page.waitForSelector(`[data-fable-status="${outcome}"]`);
      const settled = await measure();
      assert.ok(loading.height > 0);
      assert.equal(loading.cards.length, 2);
      for (const key of ["height", "highlightsTop"]) {
        assert.ok(
          Math.abs(settled[key] - loading[key]) <= 1,
          `${key}: ${JSON.stringify({ loading, settled })}`,
        );
      }
      for (const [index, card] of loading.cards.entries()) {
        assert.ok(Math.abs(card.height - settled.cards[index].height) <= 1);
      }
      console.log(width, height, theme, outcome, JSON.stringify({ loading, settled }));
    } finally {
      await page.close();
    }
  }

  await verify(1440, 900, "ready", "dark");
  await verify(768, 1024, "ready", "light");
  await verify(390, 844, "ready", "dark");
  await verify(320, 700, "ready", "light");
  await verify(390, 844, "empty", "light");
  await verify(390, 844, "error", "dark");
} finally {
  await browser?.close();
  await server.close();
}
