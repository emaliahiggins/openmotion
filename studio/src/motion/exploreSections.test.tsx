// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ScenarioHighlights } from "./exploreSections";

vi.mock("./ScenarioHighlights", () => {
  throw new Error("Failed to fetch dynamically imported module");
});

it("keeps Explore usable when a recommendation chunk is unavailable", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <>
          <h1>Explore</h1>
          <ScenarioHighlights onStartScenario={vi.fn()} onOpenHub={vi.fn()} />
        </>,
      );
    });
    await vi.waitFor(() => {
      expect(container.querySelector('[role="alert"]')).not.toBeNull();
      expect(container.textContent).toContain("Reload page");
    });
    expect(container.querySelector("h1")?.textContent).toBe("Explore");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
