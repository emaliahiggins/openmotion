import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { esmExternalRequirePlugin } from "rolldown/plugins";
import ts from "typescript-5";
import { defineConfig, type Plugin } from "vite";
import { motionPackageGraph } from "../../scripts/boundary/motion-package-graph.ts";
import { createStudioBrowserConfig } from "../../studio/vite.config.ts";
import { hostedFontsPlugin } from "../design-system/hosted-fonts.mjs";
import { hostedFontLicenses, hostedFontTokens } from "./hosted-fonts.ts";
import pkg from "./package.json" with { type: "json" };
import { startupManifest } from "./startup.ts";
import { startupChunkGroups } from "./startup-chunks.ts";
import { hostedIconGlyphs } from "./hosted-icons.ts";

const entry = fileURLToPath(new URL("./src/App.ts", import.meta.url));
const peers = Object.keys(pkg.peerDependencies).map((peer) => new RegExp(`^${peer}(?:/|$)`));
const isPeer = (id: string) => peers.some((peer) => peer.test(id));
const mediaExtension = String.raw`\.(?:avif|gif|jpe?g|png|webp|mp4|webm|m4a|woff2)`;
const mediaFile = new RegExp(`${mediaExtension}$`, "i");

function emitImportedMedia(): Plugin {
  return {
    name: "motion:emit-imported-media",
    enforce: "pre",
    resolveId: {
      filter: { id: new RegExp(String.raw`${mediaExtension}(?:\?url)?$`, "i") },
      handler(source, importer, options) {
        // Vite's library build ignores assetsInlineLimit. Keep its normal asset
        // emission and relative URL handling so the shell can re-bundle the files.
        const suffix = source.endsWith("?url") ? "&no-inline" : "?no-inline";
        return this.resolve(source + suffix, importer, options);
      },
    },
  };
}

function packageEntry(): Plugin {
  return {
    name: "motion:package-entry",
    enforce: "post",
    generateBundle(_options, bundle) {
      function collectEagerCss(file: string, visited: Set<string>, css: Set<string>) {
        const chunk = bundle[file];
        if (chunk?.type !== "chunk" || visited.has(file)) return;
        visited.add(file);
        for (const dependency of chunk.imports) collectEagerCss(dependency, visited, css);
        for (const stylesheet of chunk.viteMetadata?.importedCss ?? []) css.add(stylesheet);
      }

      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        const bundledPeer = chunk.moduleIds.find((id) =>
          isPeer(id.split("/node_modules/").at(-1)?.split("?")[0] ?? ""),
        );
        if (bundledPeer)
          this.error(`Shared dependency bundled in ${chunk.fileName}: ${bundledPeer}`);
        const stylesheets = new Set(chunk.isEntry ? undefined : chunk.viteMetadata?.importedCss);
        if (chunk.isEntry) collectEagerCss(chunk.fileName, new Set(), stylesheets);
        const cssImports = [...stylesheets].map((file) => {
          const href = posix.relative(posix.dirname(chunk.fileName), file);
          return `import ${JSON.stringify(href.startsWith(".") ? href : "./" + href)};\n`;
        });
        chunk.code = cssImports.join("") + chunk.code;
      }

      const declaration = ts.transpileDeclaration(readFileSync(entry, "utf8"), {
        fileName: entry,
        reportDiagnostics: true,
      });
      if (declaration.diagnostics?.length) {
        this.error(
          ts.formatDiagnosticsWithColorAndContext(declaration.diagnostics, {
            getCanonicalFileName: (file) => file,
            getCurrentDirectory: () => import.meta.dirname,
            getNewLine: () => "\n",
          }),
        );
      }
      this.emitFile({ type: "asset", fileName: "App.d.ts", source: declaration.outputText });
    },
  };
}

const shared = createStudioBrowserConfig();

export default defineConfig({
  ...shared,
  base: "./",
  publicDir: false,
  css: { ...shared.css, postcss: { plugins: [...shared.css.postcss.plugins, hostedFontTokens] } },
  plugins: [
    ...shared.plugins,
    emitImportedMedia(),
    hostedIconGlyphs(),
    hostedFontsPlugin(),
    hostedFontLicenses(),
    esmExternalRequirePlugin({ external: peers }),
    packageEntry(),
    startupManifest(),
    motionPackageGraph(),
  ],
  worker: { plugins: () => [motionPackageGraph(true)] },
  experimental: {
    renderBuiltUrl(filename, { hostId, hostType, type }) {
      if (type !== "asset" || !mediaFile.test(filename)) return;
      // Keep the opt-out on relative URLs so composing the package in a
      // second Vite build also leaves small media as independent files.
      const relative = posix.relative(posix.dirname(hostId), filename);
      const url = `${relative.startsWith(".") ? relative : "./" + relative}?no-inline`;
      return hostType === "js"
        ? { runtime: `new URL(${JSON.stringify(url)}, import.meta.url).href` }
        : url;
    },
  },
  build: {
    lib: { entry: { App: entry }, formats: ["es"] },
    outDir: fileURLToPath(new URL("./dist", import.meta.url)),
    emptyOutDir: true,
    cssCodeSplit: true,
    rolldownOptions: {
      preserveEntrySignatures: "allow-extension",
      output: {
        strictExecutionOrder: true,
        sanitizeFileName: (name) => name.replace(/[^\w./-]/g, "_"),
        codeSplitting: {
          groups: startupChunkGroups(),
        },
      },
    },
    chunkSizeWarningLimit: 4500,
  },
});
