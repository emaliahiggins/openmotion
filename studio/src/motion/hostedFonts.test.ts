// @vitest-environment happy-dom
import { createFakeHost } from "@opendesignai/contracts/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mount } from "../../../packages/motion/src/App";
import { mount as mountStudio } from "./App";

vi.mock("./App", () => ({ mount: vi.fn() }));

class TestFontFace {
  constructor(
    readonly family: string,
    readonly source: string,
    readonly descriptors: FontFaceDescriptors,
  ) {}
}

const faces = new Set<TestFontFace>();
const mockMount = vi.mocked(mountStudio);
const context = createFakeHost({ product: "motion" }).context();

beforeEach(() => {
  Object.defineProperty(window, "FontFace", { configurable: true, value: TestFontFace });
  Object.defineProperty(document, "fonts", { configurable: true, value: faces });
  mockMount.mockReset();
  mockMount.mockReturnValue({ ready: Promise.resolve(), unmount: vi.fn() });
});

afterEach(() => {
  Reflect.deleteProperty(window, "FontFace");
  Reflect.deleteProperty(document, "fonts");
  faces.clear();
});

it("registers the hosted families for the lifetime of the mount", async () => {
  const handle = await mount(document.createElement("div"), context);
  expect([...faces].map(({ family, descriptors }) => [family, descriptors])).toEqual([
    ["OpenMotion IBM Plex Mono", { display: "swap", style: "normal", weight: "400" }],
    ["OpenMotion Instrument Serif", { display: "swap", style: "normal", weight: "400" }],
    ["OpenMotion Instrument Serif", { display: "swap", style: "italic", weight: "400" }],
  ]);
  await handle.unmount();
  expect(faces.size).toBe(0);
});

it("releases the faces if the studio fails to become ready", async () => {
  const error = new Error("Mount failed");
  mockMount.mockReturnValueOnce({ ready: Promise.reject(error), unmount: vi.fn() });
  await expect(mount(document.createElement("div"), context)).rejects.toBe(error);
  expect(faces.size).toBe(0);
});

it("releases the faces even if the studio fails to unmount", async () => {
  const error = new Error("Unmount failed");
  mockMount.mockReturnValueOnce({
    ready: Promise.resolve(),
    unmount: () => Promise.reject(error),
  });
  const handle = await mount(document.createElement("div"), context);
  await expect(handle.unmount()).rejects.toBe(error);
  expect(faces.size).toBe(0);
});

it("keeps the second host's faces registered after the first host unmounts", async () => {
  const first = await mount(document.createElement("div"), context);
  const firstFaces = [...faces];
  const second = await mount(document.createElement("div"), context);
  const secondFaces = [...faces].filter((face) => !firstFaces.includes(face));
  expect(secondFaces).toHaveLength(3);
  await first.unmount();
  expect([...faces]).toEqual(secondFaces);
  await second.unmount();
  expect(faces.size).toBe(0);
});
