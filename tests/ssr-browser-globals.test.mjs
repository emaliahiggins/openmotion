import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findBrowserGlobals } from "../scripts/boundary/ssr-browser-globals.mjs";

function fixture(t, files, allowlist) {
  const root = mkdtempSync(join(tmpdir(), "motion-ssr-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "studio"));
  writeFileSync(
    join(root, "studio/tsconfig.json"),
    JSON.stringify({
      compilerOptions: { moduleResolution: "bundler", module: "esnext" },
      files: ["../entry.ts"],
    }),
  );
  for (const [file, source] of Object.entries(files)) writeFileSync(join(root, file), source);
  return findBrowserGlobals(root, ["entry.ts"], allowlist);
}

test("reports browser globals reached through static re-exports", (t) => {
  const problems = fixture(t, {
    "entry.ts": `export { viewport } from "./browser";`,
    "browser.ts": `export const viewport = window.innerWidth;\nexport const storage = globalThis["localStorage"];`,
  });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /^browser\.ts:1:25: module-scope access to window\..*dynamic import\./);
  assert.match(problems[1], /^browser\.ts:2:\d+: module-scope access to localStorage\./);
});

test("allows deferred reads, typeof probes and local names", (t) => {
  assert.deepEqual(
    fixture(t, {
      "entry.ts": `
      export const load = () => document.body;
      export const later = import("./browser");
      export type { Shape } from "./browser";
      export const server = typeof (window) === "undefined";
      export const property = { window: 1 }.window;
      const navigator = "local";
      export const local = { navigator };
      export class Deferred { field = window.innerWidth; }
    `,
      "browser.ts": `export const storage = localStorage; export type Shape = typeof window;`,
    }),
    [],
  );
});

test("checks eager class expressions and reads behind a typeof property access", (t) => {
  const problems = fixture(t, {
    "entry.ts": [
      "declare const window: Window;",
      "export default window;",
      "export class Element extends HTMLElement {",
      "  [localStorage.key(0)]() {}",
      "  static storage = typeof self.sessionStorage;",
      "}",
    ].join("\n"),
  });
  assert.deepEqual(
    problems.map((message) =>
      message.match(/^entry\.ts:(\d+):\d+: module-scope access to (\w+)/).slice(1),
    ),
    [
      ["2", "window"],
      ["3", "HTMLElement"],
      ["4", "localStorage"],
      ["5", "sessionStorage"],
    ],
  );
});

test("an exception covers just its matching initializer", (t) => {
  const initializer = `typeof window !== "undefined" ? window.innerWidth : 0`;
  const problems = fixture(
    t,
    {
      "entry.ts": `export const legacy = ${initializer};\nexport const added = ${initializer};`,
    },
    [{ file: "entry.ts", initializer }],
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^entry\.ts:2:\d+: module-scope access to window\./);
});
