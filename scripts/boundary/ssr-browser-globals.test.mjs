import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { allowlistGrowth, findBrowserGlobals } from "./ssr-browser-globals.mjs";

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
  assert.match(
    problems[0],
    /^browser\.ts:1:25: module-scope access to window\..*dynamically import/,
  );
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
      export const missing = typeof globalThis["document"] === "undefined";
      export const property = { window: 1 }.window;
      const navigator = "local";
      export const local = { navigator };
      export class Deferred { field = window.innerWidth; }
      declare class Ambient extends HTMLElement {}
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
      "  constructor(@dec(document) value: unknown) {}",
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
      ["5", "self"],
      ["6", "document"],
    ],
  );
});

test("checks global re-exports, destructuring and erased bindings", (t) => {
  const problems = fixture(t, {
    "entry.ts": [
      'import "./side-effect";',
      'import type { HTMLElement } from "./types";',
      "export { window };",
      "export class Widget extends HTMLElement {}",
      "export const { localStorage: storage } = globalThis;",
      "export const receiver = self;",
    ].join("\n"),
    "side-effect.ts": "const window = { location: '' };",
    "types.ts": "export type HTMLElement = object;",
  });
  assert.deepEqual(
    problems.map((message) =>
      message.match(/^entry\.ts:(\d+):\d+: module-scope access to (\w+)/).slice(1),
    ),
    [
      ["3", "window"],
      ["4", "HTMLElement"],
      ["5", "localStorage"],
      ["6", "self"],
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
    [{ file: "entry.ts", initializer, reason: "Existing fixture access" }],
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^entry\.ts:2:\d+: module-scope access to window\./);
});

test("allowlist growth fails closed and permits formatting and removals", (t) => {
  const root = mkdtempSync(join(tmpdir(), "motion-ssr-baseline-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = ".harness/ssr-browser-globals.json";
  const entry = { file: "entry.ts", initializer: "window.size", reason: "Existing fixture access" };
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  mkdirSync(join(root, ".harness"));
  writeFileSync(join(root, path), JSON.stringify([entry]));
  git("init", "-q");
  git("add", path);
  const tree = git("write-tree").toString().trim();

  assert.throws(() => allowlistGrowth(root, "", [entry]), /Pass a base Git ref/);
  assert.throws(
    () => allowlistGrowth(root, tree, [{ file: "entry.ts" }]),
    /needs a file, an initializer, and a reason/,
  );
  assert.deepEqual(allowlistGrowth(root, tree, []), []);
  assert.deepEqual(
    allowlistGrowth(root, tree, [{ ...entry, initializer: "window\r\n  .size" }]),
    [],
  );
  for (const changed of [
    [entry, entry],
    [{ ...entry, initializer: "window.other" }],
    [{ ...entry, file: "other.ts" }],
  ]) {
    assert.match(allowlistGrowth(root, tree, changed)[0], /remove the added exception/);
  }
});
