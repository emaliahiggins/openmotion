import { readFileSync } from "node:fs";
import type { CSSOptions, Plugin } from "vite";

type PostcssOptions = Exclude<NonNullable<CSSOptions["postcss"]>, string>;
type PostcssPlugin = NonNullable<PostcssOptions["plugins"]>[number];

export const hostedFontTokens = {
  postcssPlugin: "motion:hosted-font-tokens",
  OnceExit(root) {
    root.walkDecls((declaration) => {
      declaration.value = declaration.value
        .replaceAll(/var\(--(?:od|motion)-font-mono(?=[,)])/gu, "var(--motion-hosted-font-mono")
        .replaceAll(
          /var\(--(?:od|motion)-font-campaign-display(?=[,)])/gu,
          "var(--motion-hosted-font-display",
        );
    });
  },
} satisfies PostcssPlugin;

export function hostedFontLicenses(): Plugin {
  return {
    name: "motion:hosted-font-licenses",
    enforce: "post",
    generateBundle(_options, bundle) {
      const licenses = ["IBM-Plex-Mono-OFL.txt", "Instrument-Serif-OFL.txt"].map((name) =>
        readFileSync(new URL(`../design-system/fonts/${name}`, import.meta.url), "utf8").trim(),
      );
      for (const asset of Object.values(bundle)) {
        if (asset.type !== "asset" || !asset.fileName.endsWith(".css")) continue;
        const css = asset.source.toString();
        if (css.includes("OpenMotion Instrument Serif")) {
          asset.source = `/*!\n${licenses.join("\n\n")}\n*/\n${css}`;
        }
      }
    },
  };
}
