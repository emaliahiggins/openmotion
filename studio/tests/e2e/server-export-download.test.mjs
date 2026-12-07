import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { buildProjectApiPath } from "../../src/utils/projectRouting.ts";
import { launchStudioChrome } from "./chrome-executable.mjs";
import { until } from "./preview-receipt-harness.mjs";

const { values, positionals } = parseArgs({
  options: { studio: { type: "string" }, evidence: { type: "string" } },
  allowPositionals: true,
});
assert(values.studio, "pass --studio with the local Motion mount URL");
const studio = new URL(values.studio);
assert(
  studio.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(studio.hostname),
  "requires local dev auth",
);
const projects = new URL("motion-api/projects", studio.origin);
const mountPath = studio.pathname.replace(/\/$/, "");
const dialog = '[data-testid="export-dialog"]';
const open = '[data-testid="header-export"]:not(:disabled)';
const submit = dialog + ' [data-testid="renders-export"]:not(:disabled)';
const timeout = 300_000;
const source = `<!doctype html><html><body style="margin:0">
<div id="export" data-composition-id="export" data-width="640" data-height="360" data-start="0" data-duration="1" style="width:640px;height:360px;background:#234">
  <div class="clip" data-start="0" data-duration="1" data-track-index="0">Server export</div>
</div></body></html>`;

async function request(path, { method = "GET", headers, body } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, studio);
    const options = { method, headers, signal: AbortSignal.timeout(15_000) };
    const request = httpRequest(url, options, async (response) => {
      try {
        assert(
          response.statusCode >= 200 && response.statusCode < 300,
          `${method} ${url.pathname}: HTTP ${response.statusCode}`,
        );
        let text = "";
        response.setEncoding("utf8");
        for await (const chunk of response) text += chunk;
        resolve(text ? JSON.parse(text) : undefined);
      } catch (error) {
        reject(error);
      }
    });
    request.on("error", reject);
    request.end(body);
  });
}

async function createProject(title) {
  const { projectId } = await request(projects, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title, selectActive: false }),
  });
  assert(projectId, "project creation must return an ID");
  return projectId;
}

async function openExport(page) {
  await page.locator(open).setTimeout(60_000).click();
  await page.waitForSelector(dialog, { visible: true, timeout: 60_000 });
}

async function testExport(browser, title, progress) {
  const projectId = await createProject(title);
  const project = buildProjectApiPath(projectId);
  const directory = await mkdtemp(join(tmpdir(), "openmotion-server-export-"));
  const context = await browser.createBrowserContext({
    downloadBehavior: { policy: "allow", downloadPath: directory },
  });
  try {
    const filePath = project + "/files/index.html";
    const { version } = await request(filePath);
    await request(filePath, {
      method: "PUT",
      headers: { "content-type": "text/plain", "if-match": version },
      body: source,
    });

    const page = await context.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    let progressRequests = 0;
    let submissions = 0;
    await page.setRequestInterception(true);
    page.on("request", async (entry) => {
      const path = new URL(entry.url()).pathname;
      if (entry.method() === "POST" && path === project + "/render") submissions++;
      if (entry.resourceType() === "eventsource" && /^\/api\/render\/[^/]+\/progress$/.test(path)) {
        progressRequests++;
        if (progress === "reopen") return entry.respond({ status: 503 });
        if (progress === "reconnect" && progressRequests === 1) {
          return entry.respond({
            status: 200,
            contentType: "text/event-stream",
            body: ": disconnected\n\n",
          });
        }
      }
      return entry.continue();
    });

    await page.goto(new URL(`${mountPath}/editor/${projectId}`, studio).href, {
      waitUntil: "domcontentloaded",
    });
    await openExport(page);
    const settings = dialog + " details";
    await page.waitForSelector(settings, { timeout: 60_000 });
    if (!(await page.$eval(settings, (details) => details.open)))
      await page.click(settings + " summary");
    const browserSwitch =
      dialog + ' [role="switch"][aria-label="Browser export (Beta)"][aria-checked="true"]';
    if (await page.$(browserSwitch)) await page.click(browserSwitch);
    await page.waitForSelector(submit, { visible: true, timeout });
    const [accepted] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname === project + "/render",
      ),
      page.click(submit),
    ]);
    assert(accepted.ok(), `render creation: HTTP ${accepted.status()}`);
    const { jobId, filename } = await accepted.json();
    assert(jobId && filename.endsWith(".mp4"));

    const artifact = await until(
      async () => {
        await delay(1000);
        const { renders } = await request(project + "/renders");
        return renders.find((job) => job.id === jobId);
      },
      (job) => ["complete", "failed", "cancelled"].includes(job?.status),
      "server render state",
      timeout,
    );
    assert.equal(
      artifact.status,
      "complete",
      artifact.error ?? "worker did not complete the render",
    );
    assert.equal(artifact.fileAvailable, true);
    assert.notEqual(artifact.filename, filename, "fixture must exercise a changed worker filename");
    const downloadLabel = "Download " + artifact.filename;
    const download = dialog + ` button[aria-label=${JSON.stringify(downloadLabel)}]:not(:disabled)`;
    if (progress === "reopen") {
      assert(progressRequests > 0);
      await page.waitForFunction(
        (selector) =>
          document
            .querySelector(selector)
            ?.textContent.includes("The export result is not confirmed."),
        {},
        dialog,
      );
      assert(!(await page.$(download)));
      await page.click(dialog + ' button[aria-label="Close"]');
      await page.waitForSelector(dialog, { hidden: true });
      const historyRequest = page.waitForRequest(
        (request) =>
          request.method() === "GET" && new URL(request.url()).pathname === project + "/renders",
      );
      await Promise.all([
        historyRequest,
        page.waitForResponse(
          async (response) => response.ok() && response.request() === (await historyRequest),
        ),
        openExport(page),
      ]);
    }
    await page.waitForSelector(download, { visible: true, timeout: 30_000 });
    assert(
      progressRequests >= (progress === "reconnect" ? 2 : 1),
      "expected progress subscription",
    );
    const [head] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === "HEAD" &&
          /^\/api\/render\/([^/]+)\/view$/.exec(new URL(response.url()).pathname)?.[1] === jobId,
      ),
      page.click(download),
    ]);
    assert.equal(head.status(), 200);
    const file = await until(
      async () =>
        (await readdir(directory)).includes(artifact.filename)
          ? readFile(join(directory, artifact.filename))
          : null,
      (bytes) => bytes?.length === artifact.sizeBytes,
      "downloaded artifact",
    );
    assert.equal(file.toString("ascii", 4, 8), "ftyp");
    assert.equal(submissions, 1);
    if (values.evidence) {
      await mkdir(values.evidence, { recursive: true });
      await page.screenshot({ path: join(values.evidence, progress + ".png") });
    }
    console.log(
      JSON.stringify({
        title,
        progress,
        receiptFilename: filename,
        filename: artifact.filename,
        progressRequests,
        bytes: file.length,
      }),
    );
  } finally {
    await context.close();
    await rm(directory, { recursive: true, force: true });
    await request(new URL(`projects/${projectId}/trash`, projects), { method: "POST" });
  }
}

const cases = new Map([
  ["live", "中文导出"],
  ["reconnect", "Motion Export with Spaces"],
  ["reopen", "Export (final) + cut #1!"],
]);
const { browser } = await launchStudioChrome();
try {
  for (const progress of positionals.length ? positionals : cases.keys()) {
    assert(cases.has(progress), `unknown case: ${progress}`);
    await test(progress, () => testExport(browser, cases.get(progress), progress));
  }
} finally {
  await browser.close();
}
