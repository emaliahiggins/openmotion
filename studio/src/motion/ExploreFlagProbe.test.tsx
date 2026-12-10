// @vitest-environment happy-dom
import { createFakeHost } from "@opendesignai/contracts/testing";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ExploreFlagProbe } from "./ExploreFlagProbe";
import { connectMotionSession } from "./sessionSdk";

const testOrigin = "https://apps-test.powerformer.net";
const allow = { value: true, reason: "STATIC", generation: 4, digest: "a".repeat(64) };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchDecision = vi.fn<typeof fetch>();
const fakeHost = () => createFakeHost({ product: "motion" });
let host: ReturnType<typeof fakeHost>;
let disconnect: () => void;
let container: HTMLDivElement;
let root: Root;

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("location", new URL(testOrigin));
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  fetchDecision.mockReset().mockResolvedValue(response(allow));
  vi.stubGlobal("fetch", fetchDecision);
  host = fakeHost();
  disconnect = connectMotionSession(host.bridge, false);
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  disconnect();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const render = (active = true) =>
  act(async () => root.render(<ExploreFlagProbe active={active} />));
const advance = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
const marker = () => container.querySelector('[data-testid="motion-platform-flag-probe"]');
const signal = (index: number) => fetchDecision.mock.calls[index][1]?.signal;

it.each([
  "http://apps-test.powerformer.net",
  "https://apps-test.powerformer.net:8443",
  "https://apps-test.powerformer.net.example.org",
  "https://apps.powerformer.net",
  "https://apps-staging.powerformer.net",
  "https://apps-gr-a.powerformer.net",
  "http://localhost:4173",
])("never fetches or renders on %s", async (url) => {
  vi.stubGlobal("location", new URL(url));
  await render();
  await advance(30_000);
  expect(fetchDecision).not.toHaveBeenCalled();
  expect(marker()).toBeNull();
});

it("requests the exact same-origin decision, then shows only a noninteractive marker", async () => {
  await render();
  expect(fetchDecision).toHaveBeenCalledExactlyOnceWith(
    "/__od/features/v1/motion.platform.flag-probe",
    {
      method: "GET",
      credentials: "same-origin",
      mode: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal: expect.any(AbortSignal),
    },
  );
  expect(marker()?.tagName).toBe("SPAN");
  expect(marker()?.textContent).toBe("motion.platform.flag-probe");
  expect(marker()?.hasAttribute("tabindex")).toBe(false);
});

it.each([
  { value: false, reason: "DISABLED" },
  { value: false, reason: "FLAG_NOT_FOUND" },
  { value: false, reason: "ERROR" },
  { ...allow, value: false },
  { ...allow, value: "true" },
  { ...allow, reason: "DISABLED" },
  { ...allow, reason: "ERROR" },
  { ...allow, generation: undefined },
  { ...allow, generation: "4" },
  { ...allow, generation: 0 },
  { ...allow, generation: -1 },
  { ...allow, generation: 1.5 },
  { ...allow, generation: Number.MAX_SAFE_INTEGER + 1 },
  { ...allow, digest: undefined },
  { ...allow, digest: 4 },
  { ...allow, digest: "a".repeat(63) },
  { ...allow, digest: "z".repeat(64) },
  { ...allow, digest: allow.digest + "\n" },
  null,
  [],
])("fails closed for an invalid or denied decision: %j", async (body) => {
  fetchDecision.mockResolvedValueOnce(response(body));
  await render();
  expect(marker()).toBeNull();
});

it.each([401, 404, 500])("fails closed for HTTP %i", async (status) => {
  fetchDecision.mockResolvedValueOnce(response(allow, status));
  await render();
  expect(marker()).toBeNull();
});

it("fails closed on invalid JSON and network failure", async () => {
  fetchDecision.mockResolvedValueOnce(new Response("not JSON"));
  await render();
  expect(marker()).toBeNull();
  fetchDecision.mockRejectedValueOnce(new Error("network"));
  await advance(5_000);
  expect(marker()).toBeNull();
});

it.each(["false", "kill", "error", "401", "404", "malformed"])(
  "removes an existing marker after a subsequent %s",
  async (outcome) => {
    await render();
    expect(marker()).not.toBeNull();
    if (outcome === "error") fetchDecision.mockRejectedValueOnce(new Error("network"));
    else {
      const body = outcome === "malformed" ? {} : { ...allow, value: false, reason: "DISABLED" };
      fetchDecision.mockResolvedValueOnce(response(body, Number(outcome) || 200));
    }
    await advance(5_000);
    expect(marker()).toBeNull();
  },
);

it("times out the initial request and ignores a late true", async () => {
  const late = Promise.withResolvers<Response>();
  fetchDecision.mockReturnValueOnce(late.promise);
  await render();
  expect(marker()).toBeNull();
  await advance(5_000);
  expect(signal(0)?.aborted).toBe(true);
  await act(async () => late.resolve(response(allow)));
  expect(marker()).toBeNull();
});

it("removes true if the next read hangs, then can recover", async () => {
  await render();
  fetchDecision.mockReturnValueOnce(new Promise(() => {}));
  await advance(5_000);
  expect(marker()).not.toBeNull();
  await advance(5_000);
  expect(signal(1)?.aborted).toBe(true);
  expect(marker()).toBeNull();
  fetchDecision.mockResolvedValueOnce(response(allow));
  await advance(5_000);
  expect(marker()).not.toBeNull();
});

it("discards a prior true and an in-flight response on account changes", async () => {
  await render();
  const late = Promise.withResolvers<Response>();
  fetchDecision.mockReturnValueOnce(late.promise);
  await advance(5_000);
  fetchDecision.mockResolvedValueOnce(response({ value: false, reason: "DISABLED" }));
  await act(async () => host.emit("session@1", "accountChanged", { state: "signed-out" }));
  expect(signal(1)?.aborted).toBe(true);
  expect(fetchDecision).toHaveBeenCalledTimes(3);
  expect(marker()).toBeNull();
  await act(async () => late.resolve(response(allow)));
  expect(marker()).toBeNull();
  fetchDecision.mockResolvedValueOnce(response(allow));
  await act(async () => host.emit("session@1", "accountChanged", host.state.account));
  expect(marker()).not.toBeNull();
});

it("clears and stops requests when Explore or the document is hidden", async () => {
  await render(false);
  expect(fetchDecision).not.toHaveBeenCalled();
  await render();
  expect(marker()).not.toBeNull();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(marker()).toBeNull();
  await advance(20_000);
  expect(fetchDecision).toHaveBeenCalledTimes(1);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  fetchDecision.mockResolvedValueOnce(response(allow));
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(marker()).not.toBeNull();
  const late = Promise.withResolvers<Response>();
  fetchDecision.mockReturnValueOnce(late.promise);
  await advance(5_000);
  await render(false);
  expect(signal(2)?.aborted).toBe(true);
  await act(async () => late.resolve(response(allow)));
  await advance(20_000);
  expect(marker()).toBeNull();
  expect(fetchDecision).toHaveBeenCalledTimes(3);
});
