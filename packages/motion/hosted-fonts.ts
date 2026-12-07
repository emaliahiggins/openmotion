import type { CSSOptions, Plugin } from "vite";
import { hostedFontNotice, hostedFontRoles } from "../design-system/hosted-fonts.mjs";

type PostcssOptions = Exclude<NonNullable<CSSOptions["postcss"]>, string>;
type PostcssPlugin = NonNullable<PostcssOptions["plugins"]>[number];

const fontVariables = hostedFontRoles.map(({ token, variable }) => ({
  source: new RegExp(`var\\(--(?:od|motion)-${token}(?=[,)])`, "gu"),
  target: `var(${variable}`,
}));

export const hostedFontTokens = {
  postcssPlugin: "motion:hosted-font-tokens",
  OnceExit(root) {
    root.walkDecls((declaration) => {
      for (const { source, target } of fontVariables) {
        declaration.value = declaration.value.replaceAll(source, target);
      }
    });
  },
} satisfies PostcssPlugin;

export function hostedFontLicenses(): Plugin {
  return {
    name: "motion:hosted-font-licenses",
    enforce: "post",
    generateBundle(_options, bundle) {
      const notice = hostedFontNotice();
      for (const asset of Object.values(bundle)) {
        if (asset.type !== "asset" || !asset.fileName.endsWith(".css")) continue;
        const css = asset.source.toString();
        if (hostedFontRoles.every(({ variable }) => css.includes(`${variable}:`))) {
          asset.source = notice + css;
        }
      }
    },
  };
}
