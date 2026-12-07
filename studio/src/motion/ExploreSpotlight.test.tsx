// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "../legacy-shell/i18n/I18n";
import { ExploreSpotlight } from "./ExploreSpotlight";
import { motionStudioCover } from "./skillCatalog";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement, intersect: (visible: boolean) => void;
const onFirstPosterPaint = vi.fn();
const frames = new Map<number, FrameRequestCallback>();
let frameId = 0;
const connection = Object.assign(new EventTarget(), { saveData: false });
const preference = Object.assign(new EventTarget(), { matches: false });
const video = () => host.querySelector("video");
const slide = () => host.querySelector(".om-feature-slide:not([inert])")!;
const toggle = () =>
  [...slide().querySelectorAll("button")].find((button) =>
    ["Play", "Pause"].includes(button.textContent.trim()),
  )!;
function paintFrame() {
  const pending = [...frames.values()];
  frames.clear();
  act(() => pending.forEach((callback) => callback(performance.now())));
}
async function render(settlePoster = true, active = true) {
  await act(async () =>
    root.render(
      <I18nProvider initialLocale="en">
        <ExploreSpotlight
          active={active}
          onNavigate={vi.fn()}
          onOpenMotionEditor={vi.fn()}
          motionEditorDisabled={false}
          onOpenBlackFriday={vi.fn()}
          onModelHub={vi.fn()}
          onFirstPosterPaint={onFirstPosterPaint}
        />
      </I18nProvider>,
    ),
  );
  if (settlePoster) {
    act(() => slide().querySelector("img")!.dispatchEvent(new Event("load")));
    paintFrame();
    paintFrame();
  }
}

beforeEach(() => {
  onFirstPosterPaint.mockClear();
  frames.clear();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  connection.saveData = false;
  preference.matches = false;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.stubGlobal("navigator", { connection });
  vi.stubGlobal("matchMedia", () => preference);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {
        intersect = (visible) => callback([{ isIntersecting: visible }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("gives only the first poster a request before paint and releases loading on a poster error", async () => {
  await render(false);
  act(() => intersect(true));
  const poster = slide().querySelector("img")!;
  expect(poster.getAttribute("fetchpriority")).toBe("high");
  expect(poster.getAttribute("elementtiming")).toBe("motion-explore-hero");
  expect(host.querySelectorAll(".om-feature-camera img")).toHaveLength(1);
  expect(video()?.hasAttribute("src")).toBe(false);
  act(() => poster.dispatchEvent(new Event("error")));
  paintFrame();
  expect(onFirstPosterPaint).not.toHaveBeenCalled();
  paintFrame();
  expect(onFirstPosterPaint).toHaveBeenCalledTimes(1);
  expect(host.querySelectorAll(".om-feature-camera img").length).toBeGreaterThan(1);
});

it("cancels the pending paint gate while Explore is inactive", async () => {
  await render(false);
  act(() => slide().querySelector("img")!.dispatchEvent(new Event("load")));
  paintFrame();
  await render(false, false);
  paintFrame();
  expect(onFirstPosterPaint).not.toHaveBeenCalled();
  await render(false);
  paintFrame();
  paintFrame();
  expect(onFirstPosterPaint).toHaveBeenCalledTimes(1);
});

it("keeps Save-Data poster-only until Play, then requests the native MP4 without a Blob", async () => {
  connection.saveData = true;
  await render();
  act(() => intersect(true));
  expect(slide().querySelector("img")?.getAttribute("src")).toBe(motionStudioCover?.poster);
  expect(video()?.hasAttribute("src")).toBe(false);
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  act(() => {
    toggle().focus();
    toggle().click();
  });
  const player = video()!;
  expect(player.getAttribute("src")).toBe(motionStudioCover?.video);
  expect(player.muted && player.loop && player.hasAttribute("playsinline")).toBe(true);
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
  expect(fetch).not.toHaveBeenCalled();
  expect(player.style.opacity).toBe("0");
  act(() => {
    player.dispatchEvent(new Event("play"));
    player.dispatchEvent(new Event("playing"));
  });
  expect(toggle().textContent).toContain("Pause");
  expect(player.style.opacity).toBe("1");
  act(() => player.dispatchEvent(new Event("error")));
  expect(player.style.opacity).toBe("0");
  act(() => intersect(false));
  expect(player.hasAttribute("src")).toBe(false);
  expect(HTMLMediaElement.prototype.load).toHaveBeenCalled();
  act(() => intersect(true));
  expect(video()?.hasAttribute("src")).toBe(false);
});

it("respects reduced motion, releases an active transfer when Save-Data turns on, and stops in a hidden tab", async () => {
  preference.matches = true;
  await render();
  act(() => intersect(true));
  expect(video()?.hasAttribute("src")).toBe(false);
  act(() => {
    preference.matches = false;
    preference.dispatchEvent(new Event("change"));
  });
  const original = video()!;
  expect(original.getAttribute("src")).toBe(motionStudioCover?.video);
  act(() => {
    connection.saveData = true;
    connection.dispatchEvent(new Event("change"));
  });
  expect(original.hasAttribute("src")).toBe(false);
  expect(video()?.hasAttribute("src")).toBe(false);
  act(() => {
    connection.saveData = false;
    connection.dispatchEvent(new Event("change"));
  });
  const resumed = video()!;
  expect(resumed.getAttribute("src")).toBe(motionStudioCover?.video);
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(video()).toBeNull();
  expect(resumed.hasAttribute("src")).toBe(false);
});
