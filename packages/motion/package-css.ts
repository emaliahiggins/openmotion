import { posix } from "node:path";
import type { Rolldown } from "vite";

export function prependPackageCss(bundle: Rolldown.OutputBundle, chunk: Rolldown.OutputChunk) {
  function collectEagerCss(file: string, visited: Set<string>, css: Set<string>) {
    const dependency = bundle[file];
    if (dependency?.type !== "chunk" || visited.has(file)) return;
    visited.add(file);
    for (const imported of dependency.imports) collectEagerCss(imported, visited, css);
    for (const stylesheet of dependency.viteMetadata?.importedCss ?? []) css.add(stylesheet);
  }

  const stylesheets = new Set(chunk.isEntry ? undefined : chunk.viteMetadata?.importedCss);
  if (chunk.isEntry) collectEagerCss(chunk.fileName, new Set(), stylesheets);
  const cssImports = [...stylesheets].map((file) => {
    const href = posix.relative(posix.dirname(chunk.fileName), file);
    return `import ${JSON.stringify(href.startsWith(".") ? href : "./" + href)};\n`;
  });
  if (cssImports.length === 0) return;
  chunk.code = cssImports.join("") + chunk.code;
  if (chunk.map) {
    // Each import occupies one unmapped generated line; original segments retain their columns.
    chunk.map.mappings = ";".repeat(cssImports.length) + chunk.map.mappings;
    const asset = bundle[chunk.sourcemapFileName ?? ""];
    if (asset?.type !== "asset") throw new Error(`Missing CSS-prefixed map for ${chunk.fileName}`);
    asset.source = chunk.map.toString();
  }
}
