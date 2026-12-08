import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const sprite = fileURLToPath(new URL("../design-system/icons.svg", import.meta.url));
const directory = fileURLToPath(new URL("../design-system/react/", import.meta.url));
const initial = "\0motion-initial-glyphs";
const deferred = "\0motion-deferred-glyphs";

const deferredRemix = new Set([
  "align-item-left",
  "anticlockwise",
  "clockwise",
  "braces",
  "drag-move-2",
  "dropper",
  "font-size",
  "focus-mode",
  "expand-horizontal",
  "layout-column",
  "timeline-view",
  "pen-nib",
  "ruler",
  "skip-left",
  "skip-right",
  "zoom-in",
  "zoom-out",
  "align-left",
  "align-center",
  "align-right",
  "shape-2",
  "file-code",
  "closed-captioning",
  "scissors-cut",
  "volume-down",
  "volume-mute",
  "voiceprint",
]);

export function hostedIconGlyphs(): Plugin {
  return {
    name: "motion:hosted-icons",
    enforce: "pre",
    resolveId(source, importer) {
      if (source !== "../icons.svg?raw") return;
      if (importer === directory + "IconGlyph.tsx") return initial;
      if (importer === directory + "deferredGlyphs.ts") return deferred;
    },
    load(id) {
      if (id !== initial && id !== deferred) return;
      this.addWatchFile(sprite);
      const source = readFileSync(sprite, "utf8");
      const symbols = [...source.matchAll(/<symbol\b[^>]*id="([^"]+)"[^>]*>[\s\S]*?<\/symbol>/g)];
      const markup = symbols
        .filter(([, name]) => {
          const isDeferred =
            name.startsWith("ri-") &&
            deferredRemix.has(name.slice(3).replace(/-(?:line|fill)$/, ""));
          return isDeferred === (id === deferred);
        })
        .map(([symbol]) => symbol)
        .join("");
      return `export default ${JSON.stringify(id === initial ? "<!-- partial -->" + markup : markup)};`;
    },
  };
}
