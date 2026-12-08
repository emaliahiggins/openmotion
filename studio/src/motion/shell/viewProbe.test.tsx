// @vitest-environment happy-dom
import { createHostBridge, hostOk, type MountContext } from "@opendesignai/contracts";
import { createShellSdk } from "@opendesignai/shell-sdk";
import { ShellProvider } from "@opendesignai/shell-sdk/react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MotionDomScope } from "../../utils/motionDom";
import { WorkspaceHistoryContext, createWorkspaceHistory } from "../runtime/workspaceHistory";
import { useMotionViewProbe } from "./viewProbe";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const projectId = "11111111-1111-1111-1111-111111111111";
const href = `/motion/editor/${projectId}`;
const view = { route: "editor", params: { projectId } };
let container: HTMLDivElement;
let root: Root;
let nav: ReturnType<typeof createWorkspaceHistory>;

beforeEach(() => {
  history.replaceState(null, "", href);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  nav = createWorkspaceHistory();
  nav.registerWorkspaceHistoryBridge({
    basename: "/motion",
    navigate() {},
    getLocationState: () => null,
    getIndex: () => 0,
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  history.replaceState(null, "", "/");
});

function Reporter({ ready, id }: { ready: boolean; id: string }) {
  useMotionViewProbe("editor", ready, { projectId: id });
  return null;
}

it("reports only a settled editor for the committed project and clears while retrying", async () => {
  const handler = vi.fn(() => hostOk(null));
  const host = createHostBridge({
    info: { hostKind: "od-shell", shellVersion: "0.0.0", specVersion: "1", product: "motion" },
    providers: [{ id: "viewProbe@1", methods: { reportView: handler } }],
  });
  const sdk = createShellSdk(host.bridge, await host.bridge.capabilities());
  const ctx: MountContext = {
    basePath: "/motion",
    locale: "en-US",
    env: { mode: "web", features: {} },
    bridge: host.bridge,
  };
  const render = (ready: boolean, id = projectId) =>
    act(async () => {
      root.render(
        <MemoryRouter basename="/motion" initialEntries={[href]}>
          <WorkspaceHistoryContext.Provider value={nav}>
            <ShellProvider context={ctx} sdk={sdk}>
              <MotionDomScope hosted>
                <Reporter ready={ready} id={id} />
              </MotionDomScope>
            </ShellProvider>
          </WorkspaceHistoryContext.Provider>
        </MemoryRouter>,
      );
    });
  await render(false);
  expect(handler).not.toHaveBeenCalled();
  await render(true, "another-project");
  expect(handler).not.toHaveBeenCalled();
  await render(true);
  expect(handler.mock.calls).toHaveLength(1);
  expect(handler).toHaveBeenLastCalledWith({ href, view }, expect.anything());
  await render(false);
  expect(handler).toHaveBeenLastCalledWith({ href, view: null }, expect.anything());
});
