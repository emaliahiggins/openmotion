// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGlyphRegistry } from "../../../packages/design-system/react/glyphRegistry";

const { loadDeferred } = vi.hoisted(() => ({ loadDeferred: vi.fn<() => Promise<string>>() }));
vi.mock("../../../packages/design-system/icons.svg?raw", () => ({
  default: '<!-- partial --><symbol id="ri-question-line"><path data-fallback="true"/></symbol><symbol id="ri-search-line"><path data-startup="true"/></symbol>',
}));

const deferred = '<symbol id="ri-dropper-line"><path data-deferred="true"/></symbol>';

beforeEach(() => {
  vi.resetModules();
  loadDeferred.mockReset();
  vi.doMock("../../../packages/design-system/react/deferredGlyphs", async () => ({ default: await loadDeferred() }));
});
afterEach(() => {
  vi.doUnmock("../../../packages/design-system/react/deferredGlyphs");
  vi.restoreAllMocks();
});

it("shares pending glyph downloads, clears a rejected promise and retries on demand", async () => {
  const load = vi.fn<() => Promise<string>>()
    .mockRejectedValueOnce(new Error("missing chunk"))
    .mockResolvedValueOnce(deferred);
  const registry = createGlyphRegistry("<!-- partial -->", load);
  expect(registry.needsLoad("ri-dropper-line")).toBe(true);
  const first = registry.preload();
  expect(registry.preload()).toBe(first);
  await expect(first).rejects.toThrow("missing chunk");
  expect(registry.needsLoad("ri-dropper-line")).toBe(true);
  await registry.preload();
  expect(load).toHaveBeenCalledTimes(2);
  expect(registry.needsLoad("ri-dropper-line")).toBe(false);
  expect(registry.get("ri-dropper-line")?.__html).toContain("data-deferred");
});

it("keeps startup glyphs synchronous and renders deferred glyphs only when loaded", async () => {
  let resolve!: (sprite: string) => void;
  loadDeferred.mockImplementation(() => new Promise((done) => { resolve = done; }));
  const { IconGlyph, preloadIconGlyphs } = await import("../../../packages/design-system/react/IconGlyph");
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<svg><IconGlyph id="ri-search-line"/></svg>));
    expect(container.querySelector("[data-startup]")).not.toBeNull();
    expect(loadDeferred).not.toHaveBeenCalled();
    await act(async () => root.render(<svg><IconGlyph id="ri-dropper-line"/></svg>));
    await vi.waitFor(() => expect(loadDeferred).toHaveBeenCalledOnce());
    expect(container.querySelector("[data-fallback]")).toBeNull();
    expect(container.querySelector("[data-deferred]")).toBeNull();
    await act(async () => { resolve(deferred); await preloadIconGlyphs(); });
    expect(container.querySelector("[data-deferred]")).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

it("shows the existing question glyph if a deferred chunk is unavailable", async () => {
  loadDeferred.mockRejectedValue(new Error("chunk unavailable"));
  const { IconGlyph } = await import("../../../packages/design-system/react/IconGlyph");
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<svg><IconGlyph id="ri-dropper-line"/></svg>));
    await vi.waitFor(() => expect(container.querySelector("[data-fallback]")).not.toBeNull());
  } finally {
    await act(async () => root.unmount());
  }
});

it("disposes a missing-glyph subscriber while keeping the shared download usable", async () => {
  let resolve!: (sprite: string) => void;
  loadDeferred.mockImplementation(() => new Promise((done) => { resolve = done; }));
  const { IconGlyph, preloadIconGlyphs } = await import("../../../packages/design-system/react/IconGlyph");
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<svg><IconGlyph id="ri-dropper-line"/></svg>));
  await vi.waitFor(() => expect(loadDeferred).toHaveBeenCalledOnce());
  await act(async () => root.unmount());
  resolve(deferred);
  await preloadIconGlyphs();
  expect(container.childNodes).toHaveLength(0);
  expect(loadDeferred).toHaveBeenCalledOnce();
});
