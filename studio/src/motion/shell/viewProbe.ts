import type { ShellSdk } from "@opendesignai/shell-sdk";
import { useShellSdk } from "@opendesignai/shell-sdk/react";
import { useContext, useEffect } from "react";
import { UNSAFE_LocationContext } from "react-router";
import { useHostedMotion } from "../../utils/motionDom";
import { readWorkspacePage } from "../navigation/workspacePageRouting";
import { resolveActiveWorkspaceRoute } from "../router/routeRegistry";
import { useWorkspaceHistory } from "../runtime/workspaceHistory";
import { requestedProject, type WorkspaceRoute } from "../workspaceRouting";

type View = { route: string; params: Record<string, string> };
type Report = { href: string; view: View | null };
type ViewIdentity = { community?: string | null; medium?: string | null; brandKit?: string | null };
type EditorTarget = { projectId: string | null; sessionId: string | null };

export function editorTargetMatches(
  target: EditorTarget,
  requested: EditorTarget & { opened?: WorkspaceRoute },
  ready: WorkspaceRoute | null,
) {
  if (ready?.artifact && !requested.opened) {
    return ready.artifact.projectId === target.projectId && ready.sessionId === target.sessionId;
  }
  return target.projectId === requested.projectId && target.sessionId === requested.sessionId;
}

type ProbeSdk = ShellSdk & { reportView?: (report: Report) => Promise<unknown> };

function report(sdk: ProbeSdk, value: Report) {
  // The published SDK can predate this optional capability in a mixed-version composition.
  return (
    sdk.reportView ? sdk.reportView(value) : sdk.bridge.invoke("viewProbe@1", "reportView", value)
  ).catch(() => {
    // fail-open: A test-only observer must not affect product rendering.
  });
}

export function useMotionViewProbe(
  route: string,
  ready: boolean,
  params: Record<string, string> = {},
  identity: ViewIdentity = {},
) {
  const sdk = useShellSdk();
  const hosted = useHostedMotion();
  const routerLocation = useContext(UNSAFE_LocationContext)?.location;
  const nav = useWorkspaceHistory();
  const serialized = JSON.stringify({ params, identity });
  useEffect(() => {
    if (!hosted || !sdk?.available("viewProbe@1") || !routerLocation || !ready) return;
    const { pathname, search, hash } = routerLocation;
    if (
      nav.workspacePathname(location.pathname) !== pathname ||
      location.search !== search ||
      location.hash !== hash
    )
      return;
    const page = readWorkspacePage(search, hash, nav.workspacePagePathname(routerLocation));
    const active = resolveActiveWorkspaceRoute(page, {
      templatesPage: page.templates,
      standaloneMcp: page.settings === "mcp" && !page.mcpInSettings,
    }).id;
    if (page.template && !page.templates) return;
    const { params: viewParams, identity: expectedIdentity } = JSON.parse(serialized) as {
      params: Record<string, string>;
      identity: ViewIdentity;
    };
    const expected =
      route === "home"
        ? "motion"
        : route === "editor-error"
          ? "editor"
          : route === "settings" && viewParams.section === "brand-kit"
            ? "brand-kit"
            : route === "settings" && viewParams.section === "mcp" && !page.mcpInSettings
              ? "mcp"
              : route;
    if (route === "settings" && page.settings !== viewParams.section) return;
    if (active !== expected) return;
    if (active === "editor") {
      const requested = requestedProject(search, hash, pathname);
      if ((requested || undefined) !== viewParams.projectId) return;
    }
    if (
      route === "explore" &&
      (page.community !== expectedIdentity.community || page.medium !== expectedIdentity.medium)
    )
      return;
    if (
      route === "settings" &&
      viewParams.section === "brand-kit" &&
      page.brandKit !== expectedIdentity.brandKit
    )
      return;
    const href = location.pathname + search + hash;
    void report(sdk, { href, view: { route, params: viewParams } });
    return () => {
      void report(sdk, { href, view: null });
    };
  }, [hosted, sdk, routerLocation, nav, route, ready, serialized]);
}
