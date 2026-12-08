import { readFileSync } from "node:fs";
import type { Plugin } from "vite";
import manifest from "./open-design.json" with { type: "json" };
import { startupStyles } from "./startup-styles.ts";
import { exploreStartupGraph } from "./startup-chunks.ts";

function inlineBrandGraphic(path: string) {
  return readFileSync(new URL(`../design-system/${path}`, import.meta.url), "utf8")
    .replace(/^<!--[\s\S]*?-->\s*/, "")
    .replace(/fill="(?:#202020|white)"/g, 'fill="currentColor"')
    .replace("<svg ", '<svg aria-hidden="true" ')
    .trim();
}

export function startupManifest(): Plugin {
  return {
    name: "motion:startup-manifest",
    generateBundle(_options, bundle) {
      const standalone = readFileSync(new URL("../../studio/index.html", import.meta.url), "utf8");
      const chinese = standalone.match(/class="motion-loading-label">([^<]+)<\/span>/)?.[1];
      const english = standalone.match(
        /querySelector\("\.motion-loading-label"\)\.textContent = "([^"]+)"/,
      )?.[1];
      if (!chinese || !english) this.error("Cannot read the standalone Motion startup labels.");
      const css = startupStyles();
      const mark = inlineBrandGraphic("brand/loading-mark.svg");
      const wordmark = inlineBrandGraphic("opendesign-dark.svg");
      const html = `<div class="om-startup-frame">
  <div class="om-startup-header" aria-hidden="true">
    <span class="om-startup-brand">${wordmark}${mark}</span>
    <div class="om-startup-nav">
      <span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span>
    </div>
    <div class="om-startup-actions"><span></span><span></span><span></span></div>
  </div>
  <div class="om-startup-workspace" data-od-startup-content role="status">
    <div class="motion-loading">
      <span class="motion-loading-mark" aria-hidden="true">${mark}</span>
      <span class="motion-loading-label" lang="en">${english}</span>
      <span class="motion-loading-label" lang="zh-CN">${chinese}</span>
    </div>
  </div>
</div>`;
      this.emitFile({
        type: "asset",
        fileName: "open-design.json",
        source: JSON.stringify({
          ...manifest,
          $schema: `../${manifest.$schema}`,
          od: {
            ...manifest.od,
            app: {
              ...manifest.od.app,
              loading: { version: "1", html, css, providesHeader: true },
              preload: [manifest.od.app.mount.expose],
            },
          },
        }),
      });
      const poster = bundle["bubble-field.webp"];
      if (poster?.type !== "asset") this.error("Missing Explore startup poster");
      this.emitFile({
        type: "asset",
        fileName: "explore-startup.json",
        source: JSON.stringify({
          poster: poster.fileName,
          width: 1280,
          height: 720,
          graph: exploreStartupGraph(bundle),
        }),
      });
    },
  };
}
