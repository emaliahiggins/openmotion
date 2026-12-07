import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    "studio-url": { type: "string" },
    "playwright-package-json": { type: "string" },
  },
});
const endpoint = new URL(values["studio-url"]);
assert(["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname));
const { chromium, expect } = createRequire(values["playwright-package-json"])("@playwright/test");
const browser = await chromium.launch();
const end = Date.parse("2026-12-12T00:00:00+08:00");

async function verifyCampaign(signedIn) {
  const viewport = signedIn ? { width: 390, height: 844 } : { width: 1440, height: 950 };
  const context = await browser.newContext({ baseURL: endpoint.origin, locale: "en-US", viewport });
  try {
    await context.route("**/account/summary*", (route) =>
      route.fulfill({
        status: signedIn ? 200 : 401,
        json: {
          authenticated: signedIn,
          authMode: "oidc",
          upgradeHandoffEnabled: true,
          ...(signedIn && {
            user: { id: "test-user", appUserId: "test-app-user" },
            activeWorkspace: { id: "test-workspace", name: "Test workspace", role: "owner" },
            billing: { plan: "free" },
          }),
        },
      }),
    );
    await context.route("**/__od/campaigns", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), date: "" } });
    });
    const page = await context.newPage();
    await page.clock.install({ time: end - 60_000 });
    const modal = page.getByTestId("magi2-launch-modal-backdrop");
    const banner = page.getByRole("complementary", { name: "Black Friday campaign banner" });
    await page.goto("/motion/editor");
    await expect(banner).toBeVisible();
    await page.clock.runFor(500);
    await expect(modal).toHaveCount(0);

    await page.goto("/motion/explore");
    const hero = page.getByRole("heading", { name: "Create Unlimited" });
    const heroClaim = page.getByRole("link", { name: "Claim 50% Off", exact: true });
    await expect(modal).toBeAttached();
    await expect(modal).toBeVisible();
    const modalClose = modal.getByRole("button", { name: "Close Black Friday popup" });
    const modalLink = modal.getByRole("link", { name: "Start Unlimited" });
    await expect(modalClose).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(modalLink).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(modalClose).toBeFocused();
    for (const style of ["serifRoman", "serifItalic"]) {
      await expect(hero.locator(`[class*=${style}]`)).toHaveCSS(
        "font-family",
        /^"OpenMotion Instrument Serif"/u,
      );
    }
    await expect(modal.locator('[class*="countdownTime"]')).toHaveCSS(
      "font-family",
      /^"OpenMotion IBM Plex Mono"/u,
    );
    const loadedFaces = await page.evaluate(async () => {
      const requested = [
        '400 16px "Albert Sans"',
        '400 16px "OpenMotion IBM Plex Mono"',
        '400 32px "OpenMotion Instrument Serif"',
        'italic 400 32px "OpenMotion Instrument Serif"',
      ];
      return Promise.all(
        requested.map(async (face) =>
          (await document.fonts.load(face)).some((font) => font.status === "loaded"),
        ),
      );
    });
    assert.deepEqual(loadedFaces, [true, true, true, true]);
    await expect(modalLink).toHaveAttribute("href", /\/cloud\/dashboard\?billing=plan&/u);
    await expect(modalLink).toHaveAttribute(
      "href",
      /utm_medium=modal.*utm_campaign=black_friday_2026/u,
    );
    await expect(banner).toHaveCount(0);
    await expect(heroClaim).toHaveAttribute(
      "href",
      /utm_medium=hero.*utm_campaign=black_friday_2026/u,
    );

    await modalClose.dispatchEvent("click");
    await expect(modal).toHaveCount(0);
    await page.reload();
    await expect(hero).toBeVisible();
    await expect(modal).toHaveCount(0);
    await context.route("https://open-design.ai/pricing/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>Pricing</title>" }),
    );
    await page.evaluate(() => {
      window.addEventListener(
        "auxclick",
        (event) => {
          const link = event.target.closest("a");
          if (link) document.documentElement.dataset.clickedOfferHref = link.href;
        },
        { once: true },
      );
    });
    const [pricing] = await Promise.all([
      context.waitForEvent("page"),
      heroClaim.click({ button: "middle" }),
    ]);
    const href = new URL(await page.locator("html").getAttribute("data-clicked-offer-href"));
    await expect(pricing).toHaveURL(
      (url) =>
        url.pathname === href.pathname &&
        url.searchParams.get("od_entry_id") === href.searchParams.get("od_entry_id"),
    );
    await expect(page).toHaveURL(/\/motion\/explore$/u);
    const cdp = await context.newCDPSession(page);
    await cdp.send("DOMStorage.enable");
    const storedCheckout = async () => {
      const { entries } = await cdp.send("DOMStorage.getDOMStorageItems", {
        storageId: { securityOrigin: endpoint.origin, isLocalStorage: false },
      });
      return entries.find(([key]) => key === "od.shell.v1.billing.pending-checkout")?.[1];
    };
    await expect.poll(storedCheckout).toBeDefined();
    const pending = JSON.parse(await storedCheckout());
    await cdp.detach();
    assert.equal(pending?.fields.entry_id, href.searchParams.get("od_entry_id"));
    assert.equal(pending.fields.placement, "motion:explore.hero");
    assert.equal(pending.fields.campaign_id, "black_friday_2026");
    assert.deepEqual(
      pending.scope,
      signedIn ? { accountId: "test-user", workspaceId: "test-workspace" } : undefined,
    );
    await pricing.close();
    await context.route("**/auth/upgrade-handoff?*", (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>Billing handoff</title>" }),
    );
    await heroClaim.click();
    await expect(page).toHaveTitle("Billing handoff");
    const handoff = new URL(page.url()).searchParams;
    assert.equal(handoff.get("targetPath"), "/pricing");
    assert.equal(handoff.get("utm_campaign"), "black_friday_2026");
    assert.equal(handoff.get("utm_medium"), "hero");
    assert.equal(handoff.get("expectedAppUserId"), signedIn ? "test-app-user" : null);

    await page.goto("/motion/model-hub/seedance-2-5");
    const hubOffer = page.getByRole("link", { name: "Black Friday 50% Off", exact: true });
    await expect(banner).toBeVisible();
    await expect(hubOffer).toHaveAttribute(
      "href",
      /utm_medium=model_hub.*utm_campaign=black_friday_2026/u,
    );
    await page.clock.pauseAt(end - 1);
    await expect(banner).toBeVisible();
    await expect(hubOffer).toBeVisible();
    await page.clock.runFor(100);
    await expect(banner).toHaveCount(0);
    await expect(hubOffer).toHaveCount(0);
    await expect(page).toHaveURL(/\/motion\/model-hub\/seedance-2-5$/u);
  } finally {
    await context.close();
  }
}

async function verifyHostedDestinations() {
  const context = await browser.newContext({ baseURL: endpoint.origin, locale: "zh-CN" });
  try {
    const path = "/custom-billing/annual?offer=annual&offer=studio#plans";
    const pricing = new URL(path, endpoint);
    await context.route("**/__od/registry", async (route) => {
      const response = await route.fetch();
      const registry = await response.json();
      await route.fulfill({
        response,
        json: { ...registry, links: { ...registry.links, pricing: path } },
      });
    });
    await context.route("**/motion/**", async (route) => {
      if (!route.request().isNavigationRequest()) return route.continue();
      const response = await route.fetch();
      const body = (await response.text()).replace(
        /<script type="application\/json" id="od-public-registry">[^<]*<\/script>/u,
        "",
      );
      await route.fulfill({ response, body });
    });
    await context.route("**/__od/campaigns", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), date: "" } });
    });
    await context.route("**/custom-billing/annual?*", (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>Custom Pricing</title>" }),
    );
    await context.addCookies([{ name: "od_bf_magi2_modal_seen", value: "1", url: endpoint.href }]);
    const page = await context.newPage();
    await page.clock.install({ time: end - 60_000 });

    async function checkNative(medium, click) {
      const link = page.locator(`a[href*="utm_medium=${medium}&"]`).first();
      const check = (url) =>
        url.origin === pricing.origin &&
        url.pathname === pricing.pathname &&
        url.hash === pricing.hash &&
        url.searchParams.getAll("offer").join(",") === "annual,studio" &&
        url.searchParams.get("utm_medium") === medium &&
        url.searchParams.get("utm_campaign") === "black_friday_2026";
      await expect(link).toBeVisible();
      const copied = new URL(await link.getAttribute("href"));
      assert(check(copied), `Unexpected copied ${medium} link: ${copied}`);
      const [tab] = await Promise.all([context.waitForEvent("page"), link.click(click)]);
      await expect(tab).toHaveURL(check);
      await tab.close();
    }

    await page.goto("/motion/explore");
    await checkNative("hero", { button: "middle" });
    await page.goto("/motion/model-hub/seedance-2-5");
    await checkNative("banner", { modifiers: ["ControlOrMeta"] });
    await checkNative("model_hub", { button: "middle" });
  } finally {
    await context.close();
  }
}

async function verifyLandscapeCampaign() {
  const viewport = { width: 874, height: 402 };
  const context = await browser.newContext({
    baseURL: endpoint.origin,
    locale: "en-US",
    viewport,
    reducedMotion: "reduce",
  });
  try {
    await context.route("**/account/summary*", (route) =>
      route.fulfill({
        status: 401,
        json: { authenticated: false, authMode: "oidc", upgradeHandoffEnabled: true },
      }),
    );
    await context.route("**/cloud/dashboard?*", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<title>Landscape campaign console</title>",
      }),
    );
    await context.route("**/__od/campaigns", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), date: "" } });
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const insets = { left: 62, right: 62, bottom: 20 };
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets });
    await page.clock.install({ time: end - 60_000 });
    await page.goto("/motion/explore");

    const modal = page.getByTestId("magi2-launch-modal");
    const close = modal.getByRole("button", { name: "Close Black Friday popup" });
    const cta = modal.getByRole("link", { name: "Start Unlimited" });
    await expect(close).toBeInViewport({ ratio: 1 });
    const bounds = await modal.boundingBox();
    assert(bounds);
    assert(bounds.x >= insets.left, "Campaign crosses the left safe area");
    assert(
      bounds.x + bounds.width <= viewport.width - insets.right,
      "Campaign crosses the right safe area",
    );
    assert(
      bounds.y + bounds.height <= viewport.height - insets.bottom,
      "Campaign crosses the bottom safe area",
    );
    await expect(modal).toHaveCSS("overflow-y", "auto");
    await expect(close).toBeFocused();
    await close.click({ trial: true });
    await page.keyboard.press("Tab");
    await expect(cta).toBeFocused();
    await expect(cta).toBeInViewport({ ratio: 1 });
    await cta.click({ trial: true });
    await page.keyboard.press("Enter");
    await expect(page).toHaveTitle("Landscape campaign console");
    const destination = new URL(page.url());
    assert.equal(destination.pathname, "/cloud/dashboard");
    assert.equal(destination.searchParams.get("billing"), "plan");
    assert.equal(destination.searchParams.get("utm_campaign"), "black_friday_2026");
    assert.equal(destination.searchParams.get("utm_medium"), "modal");
  } finally {
    await context.close();
  }
}

try {
  for (const signedIn of [false, true]) {
    await verifyCampaign(signedIn);
    console.log(`Hosted Black Friday focus and expiry passed (signed in: ${signedIn})`);
  }
  await verifyHostedDestinations();
  console.log("Hosted Black Friday native destinations passed");
  await verifyLandscapeCampaign();
  console.log("Hosted Black Friday landscape safe area passed");
} finally {
  await browser.close();
}
