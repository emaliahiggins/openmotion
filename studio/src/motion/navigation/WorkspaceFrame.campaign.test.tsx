// @vitest-environment happy-dom
import { createFakeHost } from "@opendesignai/contracts/testing";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mount } from "../App";
import { StandaloneSlotsContext } from "../StandaloneSlotsContext";
import { setCachedCloudDisklessMode } from "../runtime/cloudRuntime";

const welcome = vi.hoisted(() => vi.fn((_props: { suppressed: boolean }) => null));

vi.mock("../campaign", async (load) => ({
  ...(await load<typeof import("../campaign")>()),
  Magi2LaunchModal: welcome,
}));

let element: HTMLDivElement;
let handle: ReturnType<typeof mount> | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  element = document.createElement("div");
  document.body.append(element);
  setCachedCloudDisklessMode(false);
  welcome.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({}, { status: 401 })),
  );
});

afterEach(async () => {
  await act(async () => handle?.unmount());
  handle = undefined;
  element.remove();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

it.each([
  { path: "/motion/editor", basePath: "/motion", suppressed: true },
  { path: "/motion/explore", basePath: "/motion", suppressed: false },
  { path: "/editor", basePath: "/", suppressed: false },
])("sets the campaign welcome gate on $path", async ({ path, basePath, suppressed }) => {
  history.replaceState(null, "", path);
  const host = createFakeHost({ product: "motion", basePath });
  await act(async () => {
    handle = mount(
      element,
      host.context(),
      basePath === "/"
        ? {
            rootOptions: {},
            overlay: null,
            wrapRoot: (app) => (
              <StandaloneSlotsContext.Provider value={{ magi2Modal: welcome }}>
                {app}
              </StandaloneSlotsContext.Provider>
            ),
          }
        : undefined,
    );
    await handle.ready;
  });
  await vi.waitFor(() => expect(welcome.mock.lastCall?.[0].suppressed).toBe(suppressed));
});
