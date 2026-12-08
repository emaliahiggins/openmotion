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
import { editorTargetMatches, useMotionViewProbe } from "./viewProbe";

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

function Reporter(props: {
  route: string;
  ready: boolean;
  params: Record<string, string>;
  identity?: Parameters<typeof useMotionViewProbe>[3];
}) {
  useMotionViewProbe(props.route, props.ready, props.params, props.identity);
  return null;
}

async function setupReporter() {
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
  const render = (props: Parameters<typeof Reporter>[0], at = href) =>
    act(async () => {
      history.replaceState(null, "", at);
      root.render(
        <MemoryRouter key={at} basename="/motion" initialEntries={[at]}>
          <WorkspaceHistoryContext.Provider value={nav}>
            <ShellProvider context={ctx} sdk={sdk}>
              <MotionDomScope hosted>
                <Reporter {...props} />
              </MotionDomScope>
            </ShellProvider>
          </WorkspaceHistoryContext.Provider>
        </MemoryRouter>,
      );
    });
  return { render, handler };
}

it("reports only a settled editor for the committed project and clears while retrying", async () => {
  const { render, handler } = await setupReporter();
  const editor = { route: "editor", params: { projectId } };
  await render({ ...editor, ready: false });
  expect(handler).not.toHaveBeenCalled();
  await render({ ...editor, ready: true, params: { projectId: "another-project" } });
  expect(handler).not.toHaveBeenCalled();
  await render({ ...editor, ready: true });
  expect(handler.mock.calls).toHaveLength(1);
  expect(handler).toHaveBeenLastCalledWith({ href, view }, expect.anything());
  await render({ ...editor, ready: false });
  expect(handler).toHaveBeenLastCalledWith({ href, view: null }, expect.anything());
});

it("refuses the previous editor on a bare editor URL", async () => {
  const { render, handler } = await setupReporter();
  await render({ route: "editor", ready: true, params: { projectId } }, "/motion/editor");
  expect(handler).not.toHaveBeenCalled();
});

it("refuses a kept-alive Explore surface until its rendered filters match", async () => {
  const { render, handler } = await setupReporter();
  const at = "/motion/explore?medium=video";
  const explore = { route: "explore", ready: true, params: {} };
  await render({ ...explore, identity: { community: null, medium: null } }, at);
  expect(handler).not.toHaveBeenCalled();
  await render({ ...explore, identity: { community: null, medium: "video" } }, at);
  expect(handler).toHaveBeenLastCalledWith(
    { href: at, view: { route: "explore", params: {} } },
    expect.anything(),
  );
});

it("refuses a Brand Kit list that belongs to the previous selection", async () => {
  const { render, handler } = await setupReporter();
  const at = "/motion/brand-kit/mine";
  const settings = { route: "settings", ready: true, params: { section: "brand-kit" } };
  await render({ ...settings, identity: { brandKit: null } }, at);
  expect(handler).not.toHaveBeenCalled();
  await render({ ...settings, identity: { brandKit: "mine" } }, at);
  expect(handler).toHaveBeenLastCalledWith(
    { href: at, view: { route: settings.route, params: settings.params } },
    expect.anything(),
  );
});

it("requires the committed editor target to match the requested or canonical resolved project and session", () => {
  const first = { projectId, sessionId: "first-session" };
  expect(editorTargetMatches({ projectId, sessionId: "next-session" }, first, null)).toBe(false);
  expect(editorTargetMatches({ projectId: null, sessionId: null }, first, null)).toBe(false);
  expect(editorTargetMatches(first, first, null)).toBe(true);
  const resolved = {
    sessionId: first.sessionId,
    artifact: { id: "artifact", title: "Project", kind: "motion-project" as const, projectId },
  };
  const previouslyBare = { projectId, sessionId: null };
  expect(editorTargetMatches(first, previouslyBare, resolved)).toBe(true);
  expect(editorTargetMatches(previouslyBare, previouslyBare, resolved)).toBe(false);
});
