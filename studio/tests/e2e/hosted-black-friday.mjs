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
    await page.goto("/motion/explore");

    const modal = page.getByTestId("magi2-launch-modal-backdrop");
    const banner = page.getByRole("complementary", { name: "Black Friday campaign banner" });
    const hero = page.getByRole("heading", { name: "Create Unlimited" });
    const heroClaim = page.getByRole("link", { name: "Claim 50% Off", exact: true });
    await expect(modal).toBeAttached();
    await expect(modal).toBeVisible();
    const modalLink = modal.getByRole("link", { name: "Start Unlimited" });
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

    await modal.getByRole("button", { name: "Close Black Friday popup" }).dispatchEvent("click");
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

try {
  for (const signedIn of [false, true]) {
    await verifyCampaign(signedIn);
    console.log(`Hosted Black Friday expiry passed (signed in: ${signedIn})`);
  }
} finally {
  await browser.close();
}
