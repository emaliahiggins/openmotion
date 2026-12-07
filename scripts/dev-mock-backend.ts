import { createServer, type ServerResponse } from "node:http";
import { parseArgs } from "node:util";
import { isMain } from "../shared/entry.ts";
import type { ProjectCatalog, SavedProject } from "../shared/project-validation.ts";
import { MOTION_RUNTIME_CONFIG_ROUTE } from "../shared/spa-routes.ts";
import { buildBrowserTrackingRuntimeConfig } from "../shared/tracking-runtime-config.ts";
import { VERSION } from "../shared/version.ts";
import type { UserRecord, UserWorkspaceSummary } from "../src/auth/store.ts";
import type { AuthContext } from "../src/contracts/auth.ts";
import { CloudError } from "../src/contracts/errors.ts";
import type { ExportJobRecord } from "../src/services/export-service.ts";
import type { GatewayBillingSummary, PlatformModelGateway } from "../src/services/model-gateway.ts";
import { generateDeterministicMp4 } from "../src/services/mock-model-adapter.ts";
import { buildContentDisposition } from "../src/studio/etag.ts";

const host = "127.0.0.1";
const timestamp = Date.UTC(2026, 0, 1);
const project = {
  id: "00000000-0000-4000-8000-000000000003",
  title: "Local Motion project",
  createdAt: timestamp,
  openedAt: timestamp,
} satisfies SavedProject;
const catalog: ProjectCatalog = { activeId: project.id, projects: [project], sessions: [] };
const projectPath = `api/projects/${project.id}`;
const trackingPath = "motion-api/tracking";
const entryPath = "index.html";
const entry = {
  path: entryPath,
  filename: entryPath,
  content: `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${project.title}</title></head>
<body>
  <div id="main" data-composition-id="main" data-width="640" data-height="360" data-duration="1">
    <div id="title" class="clip" data-start="0" data-duration="1" data-track-index="0">${project.title}</div>
  </div>
</body>
</html>`,
  version: '"mock-index"',
  missing: false,
};
const tree = {
  id: project.id,
  name: project.title,
  title: project.title,
  dir: `/virtual/${project.id}`,
  revision: "mock-revision",
  entryVersion: entry.version,
  versionId: "00000000-0000-4000-8000-000000000004",
  versionNumber: 1,
  historySeq: 1,
  files: [entryPath],
  compositionRevisions: { [entryPath]: "mock-revision" },
  compositions: [entryPath],
  fonts: [],
  namingLanguage: "en",
  assetNames: {},
  assetMetadata: {},
  pendingImports: [],
};
const workspace: UserWorkspaceSummary = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "local",
  name: "Local workspace",
  role: "owner",
  externalWorkspaceId: null,
};
const account = {
  authenticated: true,
  authMode: "dev" satisfies AuthContext["authMode"],
  authMethod: "dev_bypass" satisfies AuthContext["authMethod"],
  upgradeHandoffEnabled: false,
  user: {
    id: "00000000-0000-4000-8000-000000000002",
    appUserId: null,
    email: null,
    displayName: "Local Developer",
    avatarUrl: null,
    planTier: "dev",
  } satisfies Omit<UserRecord, "oidcSub">,
  activeWorkspace: workspace,
  workspaces: [workspace],
  billing: { plan: "dev", mediaEntitlement: "included" } satisfies GatewayBillingSummary,
  modelGateway: { provider: "opendesign", mode: "mock" } satisfies {
    provider: PlatformModelGateway["providerId"];
    mode: PlatformModelGateway["mode"];
  },
};
const tracking = buildBrowserTrackingRuntimeConfig({
  posthogEnabled: false,
  reason: "environment",
});
const video = generateDeterministicMp4("local-motion");
const reads = new Map<string, unknown>([
  [
    "api/health/ready",
    {
      ok: true,
      status: "ready",
      version: VERSION,
      checks: { postgres: true, redis: true, storage: true },
    },
  ],
  ["motion-api/account/summary", account],
  [trackingPath, tracking],
  ["motion-api/projects", catalog],
]);

function json(response: ServerResponse, payload: unknown, status = 200) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}

type MockRenderJob = Pick<
  ExportJobRecord,
  "jobId" | "outputName" | "state" | "progress" | "stage"
> & {
  createdAtMs: number;
};

function renderPayload(job: MockRenderJob) {
  const complete = job.state === "completed";
  return {
    id: job.jobId,
    jobId: job.jobId,
    nativeJobId: job.jobId,
    filename: job.outputName,
    createdAt: job.createdAtMs,
    status: complete ? "complete" : "rendering",
    state: job.state,
    progress: job.progress,
    stage: job.stage,
    settings: { format: "mp4" },
    fileAvailable: complete,
    ...(complete
      ? { durationMs: 1000, workerActive: false, bytes: video.length, sizeBytes: video.length }
      : {}),
  };
}

function progressEvent(response: ServerResponse, job: MockRenderJob) {
  response.write(`event: progress\ndata: ${JSON.stringify(renderPayload(job))}\n\n`);
}

export function createMockBackend() {
  const jobs = new Map<string, MockRenderJob>();
  return createServer((request, response) => {
    const { method } = request;
    const url = URL.parse(request.url ?? "/", `http://${host}`);
    const route = url?.pathname.slice(1);
    request.resume();

    if (method === "GET" && url) {
      if (url.pathname === MOTION_RUNTIME_CONFIG_ROUTE) {
        const projectId = url.searchParams.get("projectId");
        return json(response, {
          isHyperframes: true,
          version: VERSION,
          mode: "cloud-diskless",
          diskless: true,
          multiProject: true,
          projectDir: projectId ? `/virtual/${projectId}` : "/virtual",
          previewOrigin: null,
        });
      }
      if (route && reads.has(route)) return json(response, reads.get(route));
      if (route === projectPath && url.searchParams.get("view") === "editor") {
        return json(response, tree);
      }
      if (
        route === `${projectPath}/files/${entryPath}` ||
        (route === `${projectPath}/file-source` && url.searchParams.get("path") === entryPath)
      ) {
        return json(response, entry);
      }
      if (route === `${projectPath}/renders`) {
        return json(response, { renders: [...jobs.values()].reverse().map(renderPayload) });
      }
    }

    if (method === "POST" && route === trackingPath) {
      return json(response, { ok: true, accepted: false }, 202);
    }
    if (method === "POST" && route === `${projectPath}/render`) {
      const number = jobs.size + 1;
      const id = `00000000-0000-4000-8001-${String(number).padStart(12, "0")}`;
      const job: MockRenderJob = {
        jobId: id,
        outputName: `motion-export-${number}.mp4`,
        createdAtMs: timestamp + number,
        state: "queued",
        progress: 0,
        stage: "queued",
      };
      jobs.set(id, job);
      return json(response, renderPayload(job));
    }

    const match = /^api\/render\/([^/]+)\/(progress|view|download)$/.exec(route ?? "");
    const job = match && jobs.get(match[1]);
    const action = match?.[2];
    if (job && method === "GET" && action === "progress") {
      response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      if (job.state === "queued") {
        progressEvent(response, job);
        job.state = "completed";
        job.progress = 100;
        job.stage = "completed";
      }
      progressEvent(response, job);
      return response.end();
    }
    if (
      job?.state === "completed" &&
      (method === "GET" || method === "HEAD") &&
      (action === "view" || action === "download")
    ) {
      response.writeHead(200, {
        "Content-Type": "video/mp4",
        "Content-Length": video.length,
        "Content-Disposition": buildContentDisposition(
          action === "view" ? "inline" : "attachment",
          job.outputName,
        ),
      });
      return response.end(method === "HEAD" ? undefined : video);
    }

    console.error(
      `[motion mock] Unhandled ${method ?? "request"} ${url?.pathname ?? "(invalid path)"}`,
    );
    return json(
      response,
      new CloudError("NOT_FOUND", "No mock fixture for this request.").toJSON(),
      404,
    );
  });
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({ options: { port: { type: "string", default: "4173" } } });
  const port = Number(values.port);
  if (!/^\d+$/.test(values.port) || port > 65535)
    throw new Error("--port must be between 0 and 65535.");
  const server = createMockBackend();
  server.listen(port, host, () => {
    const address = server.address();
    if (address && typeof address !== "string")
      console.log(`Motion mock listening at http://${host}:${address.port}`);
  });
}
