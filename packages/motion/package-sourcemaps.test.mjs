import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { SourceMap } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { prependPackageCss } from "./package-css.ts";
import { privatePackageMaps } from "./package-sourcemaps.ts";

const sha256 = (contents) => createHash("sha256").update(contents).digest("hex");

function location(code, marker) {
  const index = code.indexOf(marker) - 1;
  assert.ok(index >= 0, `Missing sentinel ${marker}`);
  assert.match(code[index], /["'`]/);
  const lines = code.slice(0, index).split("\n");
  return [lines.length - 1, lines.at(-1).length];
}

function assertSentinel(code, map, marker, source, original) {
  const entry = new SourceMap(map).findEntry(...location(code, marker));
  assert.equal(basename(entry.originalSource), source);
  assert.deepEqual([entry.originalLine, entry.originalColumn], location(original, marker));
  assert.equal(map.sourcesContent[map.sources.indexOf(entry.originalSource)], original);
}

test("private Motion package maps retain exact TSX locations through host and remote composition", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "motion-maps-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dist = join(root, "dist");
  const staging = join(root, "private");
  const markers = ["motion-eager-sentinel", "motion-lazy-sentinel"];
  const sources = [
    `import "./eager.css";\n\nexport function mount() {\n  return <span>{"motion-eager-sentinel"}</span>;\n}\nexport const lazy = () => import("./lazy.tsx");\n`,
    `import "./lazy.css";\n\nexport function render() {\n    return <div>{"motion-lazy-sentinel"}</div>;\n}\n`,
  ];
  const sourceFiles = ["entry.tsx", "lazy.tsx"];
  for (const [i, file] of sourceFiles.entries()) writeFileSync(join(root, file), sources[i]);
  writeFileSync(join(root, "eager.css"), ".eager { color: red }");
  writeFileSync(join(root, "lazy.css"), ".lazy { color: blue }");
  await build({
    configFile: false,
    root,
    logLevel: "silent",
    plugins: [
      {
        name: "package-css-probe",
        enforce: "post",
        generateBundle(_options, bundle) {
          for (const chunk of Object.values(bundle)) {
            if (chunk.type === "chunk") prependPackageCss(bundle, chunk);
          }
        },
      },
      privatePackageMaps(staging),
    ],
    build: {
      lib: { entry: join(root, sourceFiles[0]), formats: ["es"], fileName: "App" },
      outDir: dist,
      cssCodeSplit: true,
      rolldownOptions: { external: ["react/jsx-runtime"] },
      sourcemap: "hidden",
    },
  });
  const manifest = JSON.parse(readFileSync(join(staging, "manifest.json"), "utf8"));
  assert.match(manifest.sourceCommit, /^[a-f0-9]{40}$/);
  const files = readdirSync(dist, { recursive: true });
  assert.ok(files.every((file) => !file.endsWith(".map")));
  const jsFiles = files.filter((file) => /\.m?js$/.test(file));
  for (const [i, marker] of markers.entries()) {
    const file = jsFiles.find((name) => readFileSync(join(dist, name), "utf8").includes(marker));
    assert.ok(file);
    const code = readFileSync(join(dist, file), "utf8");
    assert.match(code, /^import "\.\/[^"]+\.css";\n/);
    assert.doesNotMatch(code, /sourceMappingURL=/);
    const map = readFileSync(join(staging, file + ".map"), "utf8");
    assert.deepEqual(manifest.files[file], { jsSha256: sha256(code), mapSha256: sha256(map) });
    assertSentinel(code, JSON.parse(map), marker, sourceFiles[i], sources[i]);
  }

  const host = join(root, "host");
  mkdirSync(host);
  const packageEntry = join(
    dist,
    jsFiles.find((file) => file.startsWith("App.")),
  );
  const hostEntry = join(host, "shell.js");
  writeFileSync(
    hostEntry,
    `import { mount, lazy } from ${JSON.stringify(packageEntry)};\nconsole.log(mount()); lazy().then(m => console.log(m.render()));\n`,
  );

  for (const [mode, input] of [
    ["b4", hostEntry],
    ["remote", packageEntry],
  ]) {
    const result = await build({
      configFile: false,
      root,
      logLevel: "silent",
      resolve: {
        alias: { "react/jsx-runtime": fileURLToPath(import.meta.resolve("react/jsx-runtime")) },
      },
      plugins: [
        {
          name: "consume-private-motion-maps",
          enforce: "pre",
          load(id) {
            if (dirname(id) !== dist || !jsFiles.includes(basename(id))) return;
            const file = basename(id);
            return {
              code: readFileSync(id, "utf8"),
              map: JSON.parse(readFileSync(join(staging, file + ".map"), "utf8")),
            };
          },
        },
      ],
      build: {
        outDir: join(root, mode),
        write: false,
        minify: true,
        sourcemap: "hidden",
        rolldownOptions: {
          input,
          external: mode === "remote" ? ["react/jsx-runtime"] : [],
          preserveEntrySignatures: mode === "remote" ? "allow-extension" : false,
        },
      },
    });
    const chunks = result.output.filter((asset) => asset.type === "chunk");
    assert.equal(
      chunks.some((chunk) => chunk.imports.includes("react/jsx-runtime")),
      mode === "remote",
    );
    for (const [i, marker] of markers.entries()) {
      const chunk = chunks.find(({ code }) => code.includes(marker));
      assert.ok(chunk, `${mode}: missing ${marker}`);
      assertSentinel(chunk.code, chunk.map, marker, sourceFiles[i], sources[i]);
    }
  }
});
