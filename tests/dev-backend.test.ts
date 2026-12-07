import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request, type IncomingMessage } from "node:http";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { test, type TestContext } from "node:test";
import { createMockBackend } from "../scripts/dev-mock-backend.ts";
import {
  buildDevBackendEnv,
  parseBackendTarget,
  startLocalBackend,
} from "../scripts/lib/dev-backend.ts";

test("builds local defaults without an environment file and applies process overrides last", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "motion-dev-env-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const defaults = buildDevBackendEnv({}, cwd);
  assert.equal(defaults.NODE_ENV, "development");
  assert.equal(defaults.AUTH_MODE, "dev");
  assert.equal(defaults.MODEL_GATEWAY_MODE, "mock");
  assert.equal(defaults.PORT, "4173");
  assert.equal(defaults.BIND_HOST, "127.0.0.1");
  assert.equal(defaults.APP_PUBLIC_ORIGIN, "http://127.0.0.1:5173");
  assert.equal(new URL(defaults.DATABASE_URL).host, "127.0.0.1:5432");
  assert.equal(defaults.REDIS_URL, "redis://127.0.0.1:6379");
  assert.equal(defaults.S3_ENDPOINT, "http://127.0.0.1:9000");
  assert.equal(defaults.S3_PUBLIC_ENDPOINT, defaults.S3_ENDPOINT);
  assert.equal(defaults.S3_BUCKET, "openmotion");
  assert.equal(defaults.S3_FORCE_PATH_STYLE, "true");

  writeFileSync(
    join(cwd, ".env.local"),
    'PORT=4174\nS3_API_PORT=9900\nREDIS_PORT=6380\nPOSTGRES_PORT=5433\nLOG_LEVEL="debug"\n',
  );
  const env = buildDevBackendEnv(
    {
      PORT: "4175",
      S3_PUBLIC_ENDPOINT: "http://localhost:9900",
    },
    cwd,
  );
  assert.equal(env.PORT, "4175");
  assert.equal(env["LOG_LEVEL"], "debug");
  assert.equal(new URL(env.DATABASE_URL).port, "5433");
  assert.equal(env.REDIS_URL, "redis://127.0.0.1:6380");
  assert.equal(env.S3_ENDPOINT, "http://127.0.0.1:9900");
  assert.equal(env.S3_PUBLIC_ENDPOINT, "http://localhost:9900");
});

test("accepts mock, local and absolute HTTP targets while rejecting invalid URLs and userinfo", () => {
  assert.equal(parseBackendTarget("mock"), "mock");
  assert.equal(parseBackendTarget("local"), "local");
  for (const value of [
    "http://127.0.0.1:4173/",
    "https://example.com/motion",
    "http://[::1]:4173/",
  ]) {
    const target = parseBackendTarget(value);
    assert.ok(target instanceof URL);
    assert.equal(target.href, value);
  }
  for (const value of [
    "",
    "/motion",
    "//example.com",
    "http:example.com",
    "https:///example.com",
    "ftp://example.com",
    "https://user@example.com",
    "https://@example.com",
    "https://example.com:99999",
    "http://example.com\\path",
  ]) {
    assert.throws(() => parseBackendTarget(value), /--backend must be/);
  }
});

async function listenOnLoopback(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}

async function listen(t: TestContext) {
  const server = createMockBackend();
  const port = await listenOnLoopback(server);
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  );
  const origin = `http://127.0.0.1:${port}`;
  const send = async (path: string, method = "GET", body?: string) => {
    const outgoing = request(new URL(path, origin), {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(3_000),
    });
    const incoming = once(outgoing, "response") as Promise<[IncomingMessage]>;
    outgoing.end(body);
    const [response] = await incoming;
    return {
      statusCode: response.statusCode,
      headers: response.headers,
      bytes: await buffer(response),
    };
  };
  return { send, port };
}

test("checks the API port before starting dependencies", async (t) => {
  const { port } = await listen(t);
  await assert.rejects(
    startLocalBackend({ env: { PORT: String(port) } }),
    /port .* already in use/,
  );
});

test("starts only missing dependencies when PostgreSQL and S3 are already listening", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "motion-dev-deps-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(
    join(cwd, "docker"),
    '#!/bin/sh\nif [ "$1" = info ]; then exit 0; fi\nprintf "%s\\n" "$@" > compose-args\nexit 42\n',
    { mode: 0o755 },
  );

  const database = await listen(t);
  const storage = await listen(t);
  const api = createServer();
  const redis = createServer();
  const [apiPort, redisPort] = await Promise.all([listenOnLoopback(api), listenOnLoopback(redis)]);
  await Promise.all([api[Symbol.asyncDispose](), redis[Symbol.asyncDispose]()]);

  await assert.rejects(
    startLocalBackend({
      cwd,
      env: {
        PATH: cwd,
        PORT: String(apiPort),
        DATABASE_URL: `postgres://127.0.0.1:${database.port}/openmotion`,
        REDIS_URL: `redis://127.0.0.1:${redisPort}`,
        S3_ENDPOINT: `http://127.0.0.1:${storage.port}`,
      },
    }),
    /exited with 42/,
  );
  assert.deepEqual(readFileSync(join(cwd, "compose-args"), "utf8").trimEnd().split("\n"), [
    "compose",
    "-f",
    "deploy/docker-compose.yml",
    "-f",
    "deploy/docker-compose.dev-deps.yml",
    "up",
    "-d",
    "--wait",
    "redis",
  ]);
});

function readJson(
  response: Pick<IncomingMessage, "statusCode" | "headers"> & { bytes: Buffer },
  status = 200,
) {
  assert.equal(response.statusCode, status);
  assert.match(response.headers["content-type"] ?? "", /^application\/json\b/);
  return JSON.parse(response.bytes.toString());
}

test("serves readiness, runtime, account, tracking and project fixtures", async (t) => {
  const { send } = await listen(t);
  const read = async (path: string) => readJson(await send(path));
  const ready = await read("api/health/ready");
  assert.equal(ready.status, "ready");
  assert.deepEqual(ready.checks, { postgres: true, redis: true, storage: true });
  const account = await read("motion-api/account/summary");
  assert.equal(account.authMethod, "dev_bypass");
  assert.equal(account.modelGateway.mode, "mock");

  const tracking = await read("motion-api/tracking");
  assert.equal(tracking.enabled, false);
  assert.equal(tracking.posthogEnabled, false);
  const record = await send("motion-api/tracking", "POST", "{}");
  assert.deepEqual(readJson(record, 202), { ok: true, accepted: false });

  const catalog = await read("motion-api/projects");
  const project = catalog.projects[0];
  assert.equal(project.id, catalog.activeId);
  const runtime = await read(`api/motion/runtime-config?projectId=${project.id}`);
  assert.equal(runtime.diskless, true);
  assert.equal(runtime.previewOrigin, null);
  const projectPath = `api/projects/${project.id}`;
  const responses = await Promise.all([
    send(`${projectPath}?view=editor`),
    send(`${projectPath}/file-source?path=index.html`),
    send(`${projectPath}/files/index.html`),
  ]);
  assert.deepEqual(
    responses.map((response) => response.statusCode),
    [200, 200, 200],
  );
  const [tree, entry, preloadedEntry] = responses.map((response) => readJson(response));
  assert.equal(tree.id, project.id);
  assert.equal(tree.dir, runtime.projectDir);
  assert.deepEqual(tree.files, ["index.html"]);
  assert.deepEqual(entry, preloadedEntry);
  assert.equal(entry.path, "index.html");
  assert.equal(entry.filename, "index.html");
  assert.equal(entry.version, tree.entryVersion);
  assert.match(entry.content, /<!doctype html>/i);
  assert.match(entry.content, /data-composition-id="main"/);
});

test("starts a render, streams progress through completion and serves MP4 bytes", async (t) => {
  const { send } = await listen(t);
  const { activeId } = readJson(await send("motion-api/projects"));
  const project = `api/projects/${activeId}`;
  assert.deepEqual(readJson(await send(`${project}/renders`)), { renders: [] });
  const render = readJson(await send(`${project}/render`, "POST"));
  assert.equal(render.state, "queued");
  assert.equal(render.jobId, render.nativeJobId);
  const job = `api/render/${render.jobId}`;
  const stream = await send(`${job}/progress`);
  assert.equal(stream.statusCode, 200);
  assert.match(stream.headers["content-type"] ?? "", /^text\/event-stream\b/);
  const events = stream.bytes
    .toString()
    .trimEnd()
    .split("\n\n")
    .map((event) => {
      const [name, data] = event.split("\n");
      assert.equal(name, "event: progress");
      return JSON.parse(data.slice("data: ".length));
    });
  assert.deepEqual(
    events.map((event) => [event.jobId, event.status, event.progress]),
    [
      [render.jobId, "rendering", 0],
      [render.jobId, "complete", 100],
    ],
  );
  assert.equal(events[1].fileAvailable, true);
  assert.deepEqual(readJson(await send(`${project}/renders`)).renders, [events[1]]);
  const replay = await send(`${job}/progress`);
  assert.equal(replay.bytes.toString().trimEnd().split("\n\n").length, 1);

  const metadata = await send(`${job}/view`, "HEAD");
  assert.equal(metadata.statusCode, 200);
  assert.equal(metadata.headers["content-type"], "video/mp4");
  assert.equal(metadata.bytes.length, 0);
  const view = await send(`${job}/view`);
  assert.equal(view.statusCode, 200);
  assert.match(view.headers["content-disposition"] ?? "", /^inline\b/);
  assert.equal(Number(metadata.headers["content-length"]), view.bytes.length);
  assert.equal(view.bytes.toString("ascii", 4, 8), "ftyp");
  const download = await send(`${job}/download`);
  assert.equal(download.statusCode, 200);
  assert.match(download.headers["content-disposition"] ?? "", /^attachment\b/);
  assert.deepEqual(download.bytes, view.bytes);
});

test("returns structured JSON 404s for unknown routes, methods and jobs", async (t) => {
  const { send } = await listen(t);
  for (const [method, path] of [
    ["GET", "missing"],
    ["POST", "api/health/ready"],
    ["GET", "api/render/unknown/progress"],
  ]) {
    const response = await send(path, method);
    assert.deepEqual(readJson(response, 404), {
      code: "NOT_FOUND",
      error: "No mock fixture for this request.",
    });
  }
});
