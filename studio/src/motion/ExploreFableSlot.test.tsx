// @vitest-environment happy-dom
import { act, lazy } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "@/shell/i18n";
import { ExploreFableSlot } from "./ExploreFableSlot";

const captureError = vi.hoisted(() => vi.fn());
vi.mock("@openmotion/observability/browser", () => ({ captureReactBoundaryError: captureError }));

it("reserves the slot while Fable loads and keeps an actionable error state if loading fails", async () => {
  let reject!: (error: Error) => void;
  const LazySpotlight = lazy(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const error = new Error("Fable chunk unavailable");
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await act(async () =>
      root.render(
        <I18nProvider initialLocale="en">
          <ExploreFableSlot>
            <LazySpotlight />
          </ExploreFableSlot>
          <section id="highlights">Explore highlights</section>
        </I18nProvider>,
      ),
    );
    const slot = () => container.querySelector("[data-fable-status]")!;
    const highlights = container.querySelector("#highlights");
    expect(slot().getAttribute("data-fable-status")).toBe("loading");
    expect(slot().getAttribute("aria-busy")).toBe("true");
    expect(slot().querySelectorAll(".om-story-item")).toHaveLength(2);
    expect(slot().querySelectorAll("img")).toHaveLength(0);
    expect(slot().querySelector("button")?.disabled).toBe(true);
    await act(async () => reject(error));
    expect(slot().getAttribute("data-fable-status")).toBe("error");
    expect(slot().getAttribute("aria-busy")).toBe("false");
    expect(slot().querySelectorAll(".om-story-item")).toHaveLength(2);
    expect(slot().querySelectorAll(".om-cover-placeholder")).toHaveLength(0);
    expect(slot().querySelector("[role=status]")?.textContent).toBe("Unavailable");
    expect(slot().querySelector("button")?.textContent).toContain("Reload page");
    expect(slot().querySelector("button")?.disabled).toBe(false);
    expect(container.querySelector("#highlights")).toBe(highlights);
    await vi.waitFor(() =>
      expect(captureError).toHaveBeenCalledWith(error, expect.anything(), "FableSlotBoundary"),
    );
  } finally {
    await act(async () => root.unmount());
    container.remove();
    consoleError.mockRestore();
  }
});
