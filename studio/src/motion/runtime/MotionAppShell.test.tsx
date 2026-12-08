// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MotionAppShell } from "./MotionAppShell";

it("defers native WebMCP registration and cancels it when the shell unmounts", async () => {
  const registerTool = vi.fn();
  Object.defineProperty(document, "modelContext", {
    value: { registerTool },
    configurable: true,
  });
  const requestIdle = vi.fn(() => 17);
  const cancelIdle = vi.fn();
  vi.stubGlobal("requestIdleCallback", requestIdle);
  vi.stubGlobal("cancelIdleCallback", cancelIdle);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<MotionAppShell>Workspace</MotionAppShell>));
    expect(container.textContent).toBe("Workspace");
    expect(requestIdle).toHaveBeenCalledOnce();
    expect(registerTool).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(document, "modelContext");
    vi.unstubAllGlobals();
  }
  expect(cancelIdle).toHaveBeenCalledWith(17);
});
