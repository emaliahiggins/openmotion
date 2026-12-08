import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Plugin } from "vite";

const sha256 = (contents: string | Uint8Array) =>
  createHash("sha256").update(contents).digest("hex");

export function privatePackageMaps(directory: string): Plugin {
  const maps = new Map<string, string | Uint8Array>();
  const files = new Map<string, { jsSha256: string; mapSha256: string | null }>();
  return {
    name: "motion:private-package-maps",
    enforce: "post",
    configResolved(config) {
      if (!config.build.write) return;
      const output = resolve(config.root, config.build.outDir);
      const inside = (parent: string, child: string) => {
        const path = relative(parent, child);
        return path === "" || (!isAbsolute(path) && !path.startsWith(".." + sep) && path !== "..");
      };
      if (inside(output, directory) || inside(directory, output)) {
        throw new Error("Motion source maps must be staged outside the package output.");
      }
      rmSync(directory, { recursive: true, force: true });
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        maps.clear();
        files.clear();
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== "chunk") continue;
          if (bundle[chunk.sourcemapFileName ?? ""]?.type === "asset") continue;
          const hasOriginalCode = Object.entries(chunk.modules).some(
            ([id, module]) => !id.startsWith("\0") && module.renderedLength > 0,
          );
          if (chunk.map || hasOriginalCode) {
            this.error(`Missing Motion package source map: ${chunk.fileName}`);
          }
          files.set(chunk.fileName, { jsSha256: sha256(chunk.code), mapSha256: null });
        }
        for (const asset of Object.values(bundle)) {
          if (asset.type !== "asset" || !/\.map$/i.test(asset.fileName)) continue;
          const file = asset.fileName.slice(0, -4);
          const js = bundle[file];
          if (!js) this.error(`Motion source map has no matching output: ${asset.fileName}`);
          const contents = js.type === "chunk" ? js.code : js.source;
          const map = JSON.parse(asset.source.toString());
          if (
            map.version !== 3 ||
            !Array.isArray(map.sources) ||
            typeof map.mappings !== "string"
          ) {
            this.error(`Invalid Motion package source map: ${asset.fileName}`);
          }
          const mapped = map.sources.length > 0;
          if (mapped) {
            if (!map.mappings || map.sourcesContent?.length !== map.sources.length) {
              this.error(`Incomplete Motion package source map: ${asset.fileName}`);
            }
            maps.set(asset.fileName, asset.source);
          }
          files.set(file, {
            jsSha256: sha256(contents),
            mapSha256: mapped ? sha256(asset.source) : null,
          });
          delete bundle[asset.fileName];
        }
        for (const file of Object.keys(bundle)) {
          if (/\.m?js$/.test(file) && !files.has(file)) {
            this.error(`Missing Motion package map receipt: ${file}`);
          }
          if (/\.map(?:\/|$)/i.test(file)) {
            this.error(`Source map path in Motion package output: ${file}`);
          }
        }
      },
    },
    writeBundle() {
      const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: import.meta.dirname,
        encoding: "utf8",
      }).trim();
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      for (const [file, source] of maps) {
        const path = join(directory, file);
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        writeFileSync(path, source, { mode: 0o600 });
      }
      writeFileSync(
        join(directory, "manifest.json"),
        JSON.stringify({ sourceCommit, files: Object.fromEntries(files) }, null, 2) + "\n",
        { mode: 0o600 },
      );
    },
  };
}
