import { act } from "react";
import { expect, vi } from "vitest";

export const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.getAttribute("aria-label") === label || node.textContent?.trim() === label,
  )!;

/** happy-dom does not load the poster or paint a frame as the browser does. */
export async function finishExplorePosterPaint() {
  const poster = document.querySelector<HTMLImageElement>(
    '.om-explore:not([hidden]) .om-feature-slide[data-scene="motion"] .om-feature-camera img',
  );
  if (!poster || poster.style.opacity !== "0") return;
  await act(async () => {
    poster.dispatchEvent(new Event("load"));
  });
  await act(async () => {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  await act(() => vi.dynamicImportSettled());
}

export async function click(label: string) {
  expect(button(label), label).toBeTruthy();
  await act(async () => button(label).click());
  if (label === "Explore") await finishExplorePosterPaint();
}

export async function traverse(delta: number) {
  await act(async () => {
    history.go(delta);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await finishExplorePosterPaint();
}
