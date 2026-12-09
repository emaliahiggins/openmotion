import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { get } from "node:http";
import { createConnection } from "node:net";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { parseSafeHttpUrl } from "../../shared/opendesign-urls.ts";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const loopback = "127.0.0.1";
const wildcardHosts = new Map([
  ["0.0.0.0", loopback],
  ["::", "::1"],
]);
const composeUp = [
  "compose",
  "-f",
  "deploy/docker-compose.yml",
  "-f",
  "deploy/docker-compose.dev-deps.yml",
  "up",
  "-d",
  "--wait",
];

export function parseBackendTarget(value: string): "mock" | "local" | URL {
  if (value === "mock" || value === "local") return value;
  const authority = /^https?:\/\/([^/?#]+)(?:[/?#]|$)/i.exec(value)?.[1];
  const url = parseSafeHttpUrl(value);
  if (url && authority && !authority.includes("@") && !value.includes("\\")) return url;
  throw new Error("--backend must be mock, local, or an absolute HTTP(S) URL without userinfo.");
}

function readLocalEnv(cwd: string): NodeJS.ProcessEnv {
  try {
    return parseEnv(readFileSync(join(cwd, ".env.local"), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

export function buildDevBackendEnv(processEnv: NodeJS.ProcessEnv, cwd = repositoryRoot) {
  const overrides = { ...readLocalEnv(cwd), ...processEnv };
  const name = "openmotion";
  const localPassword = "openmotion_local_dev";
  const user = encodeURIComponent(overrides.POSTGRES_USER || name);
  const password = encodeURIComponent(overrides.POSTGRES_PASSWORD || localPassword);
  const database = encodeURIComponent(overrides.POSTGRES_DB || name);
  const storage = `http://${loopback}:${overrides.S3_API_PORT || "9000"}`;
  return {
    ...overrides,
    NODE_ENV: overrides.NODE_ENV ?? "development",
    AUTH_MODE: overrides.AUTH_MODE ?? "dev",
    MODEL_GATEWAY_MODE: overrides.MODEL_GATEWAY_MODE ?? "mock",
    PORT: overrides.PORT ?? "4173",
    BIND_HOST: overrides.BIND_HOST ?? loopback,
    APP_PUBLIC_ORIGIN: overrides.APP_PUBLIC_ORIGIN ?? `http://${loopback}:5173`,
    DATABASE_URL:
      overrides.DATABASE_URL ??
      `postgres://${user}:${password}@${loopback}:${overrides.POSTGRES_PORT || "5432"}/${database}`,
    REDIS_URL: overrides.REDIS_URL ?? `redis://${loopback}:${overrides.REDIS_PORT || "6379"}`,
    S3_ENDPOINT: overrides.S3_ENDPOINT ?? storage,
    S3_PUBLIC_ENDPOINT: overrides.S3_PUBLIC_ENDPOINT ?? overrides.S3_ENDPOINT ?? storage,
    S3_BUCKET: overrides.S3_BUCKET ?? name,
    S3_ACCESS_KEY_ID: overrides.S3_ACCESS_KEY_ID ?? name,
    S3_SECRET_ACCESS_KEY: overrides.S3_SECRET_ACCESS_KEY ?? localPassword,
    S3_FORCE_PATH_STYLE: overrides.S3_FORCE_PATH_STYLE ?? "true",
  };
}

function connectPort(url: URL, defaultPort: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port: url.port ? Number(url.port) : defaultPort,
    });
    const finish = (connected: boolean) => {
      socket.destroy();
      resolve(connected);
    };
    socket.setTimeout(750);
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.once("timeout", () => finish(false));
  });
}

async function run(command: string, args: string[], options: SpawnOptions): Promise<void> {
  const [code, signal] = await once(spawn(command, args, options), "exit");
  if (code !== 0) throw new Error(`${command} ${args.join(" ")} exited with ${code ?? signal}.`);
}

async function ensureDependencies(cwd: string, env: ReturnType<typeof buildDevBackendEnv>) {
  const database = URL.parse(env.DATABASE_URL);
  const redis = URL.parse(env.REDIS_URL);
  const s3 = URL.parse(env.S3_ENDPOINT);
  if (!database?.hostname || !redis?.hostname || !s3?.hostname) {
    throw new Error(
      "DATABASE_URL, REDIS_URL and S3_ENDPOINT must specify TCP hosts for dependency probing.",
    );
  }
  const dependencies = [
    { service: "postgres", url: database, port: 5432 },
    { service: "redis", url: redis, port: 6379 },
    { service: "s3", url: s3, port: s3.protocol === "https:" ? 443 : 80 },
  ];
  const missing = (
    await Promise.all(
      dependencies.map(async ({ service, url, port }) =>
        (await connectPort(url, port)) ? undefined : service,
      ),
    )
  ).filter((service) => service !== undefined);
  if (missing.length === 0) return;

  const composeArgs = [...composeUp, ...missing];
  const mockCommand = "node --experimental-strip-types scripts/dev-mock-backend.ts";
  try {
    await run("docker", ["info", "--format", "{{.ServerVersion}}"], {
      cwd,
      env,
      stdio: "ignore",
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw new Error(
      `The Docker daemon is unreachable. Start Docker and retry with: docker ${composeArgs.join(" ")}\n` +
        `For UI development without Docker: ${mockCommand}`,
    );
  }
  await run("docker", composeArgs, { cwd, env, stdio: "inherit" });
}

async function waitForReadiness(url: URL, signal: AbortSignal) {
  const ready = new URL("api/health/ready", url);
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const healthy = await new Promise<boolean>((resolve) => {
      const request = get(
        ready,
        {
          signal: AbortSignal.any([signal, AbortSignal.timeout(1_000)]),
        },
        (response) => {
          response.resume();
          resolve(response.statusCode === 200);
        },
      );
      request.once("error", () => resolve(false));
    });
    signal.throwIfAborted();
    if (healthy) return;
    await delay(250);
  }
  throw new Error(`Motion API did not become ready at ${ready.href} within 60 seconds.`);
}

export async function startLocalBackend({
  cwd = repositoryRoot,
  env: processEnv,
  noDeps = false,
  withWorkers = false,
}: {
  cwd?: string;
  env: NodeJS.ProcessEnv;
  noDeps?: boolean;
  withWorkers?: boolean;
}) {
  const env = buildDevBackendEnv(processEnv, cwd);
  const connectHost = wildcardHosts.get(env.BIND_HOST) ?? env.BIND_HOST;
  const host =
    connectHost.includes(":") && !connectHost.startsWith("[") ? `[${connectHost}]` : connectHost;
  const port = Number(env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }
  const url = parseSafeHttpUrl(`http://${host}:${port}`);
  if (!url || url.pathname !== "/" || url.search || url.hash)
    throw new Error("BIND_HOST must be a hostname or IP address.");
  if (await connectPort(url, 80)) throw new Error(`The Motion API port ${port} is already in use.`);

  if (!noDeps) await ensureDependencies(cwd, env);
  for (const script of ["src/db/migrate.ts", "scripts/init-s3.ts"]) {
    await run(process.execPath, ["--experimental-strip-types", script], {
      cwd,
      env,
      stdio: "inherit",
    });
  }

  const children: ChildProcess[] = [];
  const startup = new AbortController();
  const stop = () => {
    for (const child of children) {
      if (!child.killed && child.exitCode === null && child.signalCode === null) child.kill();
    }
  };
  const fail = (error: Error) => {
    startup.abort(error);
    stop();
  };
  const launch = async (label: string, args: string[], childEnv: NodeJS.ProcessEnv) => {
    startup.signal.throwIfAborted();
    const child = spawn(process.execPath, args, { cwd, env: childEnv, stdio: "inherit" });
    children.push(child);
    child.once("error", fail);
    child.once("exit", (code, signal) =>
      fail(new Error(`${label} exited with ${code ?? signal}.`)),
    );
    await once(child, "spawn");
  };

  try {
    await launch(
      "Motion API",
      ["--watch", "--experimental-strip-types", "src/entrypoints/api.ts"],
      env,
    );
    await waitForReadiness(url, startup.signal);
    if (withWorkers) {
      for (const role of ["media", "render"]) {
        await launch(
          `Worker ${role}`,
          ["--experimental-strip-types", "src/entrypoints/worker.ts"],
          {
            ...env,
            WORKER_ROLE: role,
          },
        );
      }
    }
    startup.signal.throwIfAborted();
    return { url, processes: children, stop };
  } catch (error) {
    stop();
    throw error;
  }
}
