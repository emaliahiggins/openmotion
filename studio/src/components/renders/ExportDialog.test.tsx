// @vitest-environment happy-dom
import { act, useRef, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  hostDocumentState,
  mountHostedMotion,
  settleOverlays,
} from "../../utils/motionDom.testHelpers";
import { cleanupMounted, mountHost } from "../ui/mountHost.testHelpers";
import { ExportDialog } from "./ExportDialog";
import { useAutomationSelectionKeyboard } from "../../hooks/useAutomationSelectionKeyboard";
import { useAutomationLanes } from "../../player/components/useAutomationLanes";
import { usePlayerStore } from "../../player/store/playerStore";

vi.mock("../studioPanelImports", async () => {
  const { Select } = await import("../ui/Select");
  return {
    RenderQueuePanel: () => (
      <Select
        label="Format"
        value="mp4"
        options={[{ label: "MP4", value: "mp4" }, { label: "WebM", value: "webm" }]}
        onCommit={() => {}}
      />
    ),
  };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanupMounted);

function HeaderExport() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={trigger} data-testid="header-export" onClick={() => setOpen(true)}>
        Export
      </button>
      <ExportDialog open={open} onOpenChange={setOpen} triggerRef={trigger} />
    </>
  );
}

const panel = () => document.querySelector<HTMLElement>('[data-testid="export-dialog"]');

function pressKey(target: Element, key: string) {
  act(() => target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
}

async function openFrom(root: ParentNode) {
  const trigger = root.querySelector<HTMLButtonElement>('[data-testid="header-export"]')!;
  act(() => trigger.focus());
  act(() => trigger.click());
  await settleOverlays();
  return trigger;
}

it("traps focus without locking host scrolling when mounted, and keeps the standalone lock", async () => {
  const hosted = mountHostedMotion(<HeaderExport />);
  const trigger = await openFrom(hosted.el);
  expect(hosted.el.contains(panel())).toBe(true);
  expect(hosted.el.contains(document.querySelector(".z-140"))).toBe(true);
  expect(panel()!.contains(document.activeElement)).toBe(true);
  expect(hostDocumentState()).toEqual(hosted.before);

  pressKey(document.activeElement!, "Escape");
  await settleOverlays();
  expect(panel()).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(await hosted.unmount()).toEqual({ ...hosted.before, leftovers: 0 });

  const standalone = mountHost(<HeaderExport />);
  const unlocked = hostDocumentState();
  await openFrom(standalone);
  expect(panel()).not.toBeNull();
  expect(hostDocumentState().body).not.toBe(unlocked.body);
});

const selection = { elementKey: "track", target: "volume", t0: 0, t1: 1, v0: 0, v1: 1 };

function EditorExport() {
  const lanes = useAutomationLanes();
  useAutomationSelectionKeyboard({ lanes });
  return <HeaderExport />;
}

it("dismisses Export from its tabs without changing the editor selection", async () => {
  usePlayerStore.getState().setAutomationSelection(selection);
  const hosted = mountHostedMotion(<EditorExport />);
  const trigger = await openFrom(hosted.el);
  const hostKey = vi.fn();
  const tab = panel()!.querySelector<HTMLElement>('[role="tab"]')!;

  window.addEventListener("keydown", hostKey);
  try {
    act(() => tab.focus());
    for (const key of [" ", "Escape"]) {
      pressKey(tab, key);
    }
    await settleOverlays();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(hostKey).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().automationSelection).toEqual(selection);
  } finally {
    usePlayerStore.getState().clearAutomationSelection();
    window.removeEventListener("keydown", hostKey);
    await hosted.unmount();
  }
});

it("dismisses the format list before the export dialog", async () => {
  usePlayerStore.getState().setAutomationSelection(selection);
  const hosted = mountHostedMotion(<EditorExport />);
  try {
    const trigger = await openFrom(hosted.el);
    const format = panel()!.querySelector<HTMLElement>('[role="combobox"]')!;
    act(() => format.click());
    await settleOverlays();
    const list = document.querySelector('[role="listbox"]');
    expect(list).not.toBeNull();
    expect(list!.contains(document.activeElement)).toBe(true);

    pressKey(document.activeElement!, "Escape");
    await settleOverlays();
    expect(format.getAttribute("aria-expanded")).toBe("false");
    expect(panel()).not.toBeNull();
    expect(document.activeElement).toBe(format);

    pressKey(format, "Escape");
    await settleOverlays();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(usePlayerStore.getState().automationSelection).toEqual(selection);
  } finally {
    usePlayerStore.getState().clearAutomationSelection();
    await hosted.unmount();
  }
});
