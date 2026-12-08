import { expect, test } from "@playwright/test";
import { markPage, openHeaderSettings } from "../tests/helpers.ts";

test("shares release mismatch observation with the shell after independent Motion mount", async ({ page }) => {
  const before = `sha256:${"a".repeat(64)}`;
  const after = `sha256:${"b".repeat(64)}`;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page).toHaveURL(/\/motion\/explore$/);
  await expect(page.locator('.od-product-root[data-od-product="motion"]')).toHaveCount(1);
  await expect(page.locator(".om-app-header")).toBeVisible();
  await expect(page.locator("script[type=importmap]")).toHaveCount(1);
  await expect(page.locator('meta[name="od-release"]')).toHaveAttribute("content", before);
  await markPage(page);

  await page.route("**/__od/peer-transition-mismatch", async (route) => {
    expect(route.request().headers()["x-od-release"]).toBe(before);
    await route.fulfill({ status: 200, headers: { "x-od-release": after }, body: "ok" });
  });

  const observed = await page.evaluate(async (specifier) => {
    const map = JSON.parse(document.querySelector('script[type=importmap]')?.textContent ?? "{}");
    const entry = map.imports?.["@od/motion"];
    const scope = Object.keys(map.scopes ?? {}).find((base) => entry?.startsWith(base));
    const url = scope && map.scopes[scope][specifier];
    if (typeof url !== "string") throw new Error(`Missing shared import map entry: ${specifier}`);
    // Playwright's eval context cannot resolve bare specifiers, so use the document's exact mapped module URL.
    const { shellFetch, subscribeReleaseMismatch } = await import(new URL(url, document.baseURI).href);
    let count = 0;
    const unsubscribe = subscribeReleaseMismatch(() => count++);
    try {
      const response = await shellFetch("/__od/peer-transition-mismatch");
      return { count, header: response.headers.get("x-od-release"), body: await response.text() };
    } finally {
      unsubscribe();
    }
  }, "@opendesignai/shell-sdk");
  expect(observed).toEqual({ count: 1, header: after, body: "ok" });
  expect(await page.evaluate(() => Reflect.get(window, "odTestNoReload"))).toBe(true);

  await Promise.all([page.waitForEvent("load"), openHeaderSettings(page)]);
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, "odTestNoReload"))).toBeUndefined();
  expect(errors).toEqual([]);
});
