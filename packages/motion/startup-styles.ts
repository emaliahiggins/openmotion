import { readFileSync } from "node:fs";
import postcss from "postcss";
import tokens from "../design-system/tokens.json" with { type: "json" };

const scope = '[data-od-startup="motion"]';
const loadingSelectors = new Set([
  ".motion-loading",
  ".motion-loading-mark",
  ".motion-loading .motion-loading-mark",
  ".motion-loading-label",
]);

function sharedLoadingStyles() {
  const recipe = postcss.parse(
    readFileSync(new URL("../design-system/loading.css", import.meta.url), "utf8"),
  );
  const animations = new Set<string>();
  recipe.walkRules((rule) => {
    if (rule.parent?.type === "atrule" && rule.parent.name === "keyframes") return;
    if (!loadingSelectors.has(rule.selector)) {
      rule.remove();
      return;
    }
    const inlineMark = rule.selector === ".motion-loading-mark";
    rule.selector = `:where(${scope}) ${rule.selector}`;
    rule.walkDecls((declaration) => {
      if (declaration.prop === "animation") {
        const name = declaration.value.split(/\s+/, 1)[0];
        if (name) animations.add(name);
      }
      if (inlineMark) {
        if (declaration.prop === "background") declaration.prop = "color";
        if (declaration.prop === "mask" || declaration.prop === "-webkit-mask")
          declaration.remove();
      }
    });
  });
  recipe.walkAtRules((block) => {
    if (
      (block.name === "keyframes" && !animations.has(block.params)) ||
      block.nodes?.length === 0
    ) {
      block.remove();
    }
  });
  recipe.walkComments((comment) => {
    comment.remove();
  });
  return recipe.toString().trim();
}

function references(css: string): string[] {
  return [...css.matchAll(/var\(--motion-([a-z0-9-]+)/g)].map((match) => match[1]!);
}

export function startupStyles() {
  const geometry = readFileSync(new URL("./startup.css", import.meta.url), "utf8");
  const styles = `${sharedLoadingStyles()}\n${geometry}`;
  const dark: Record<string, string> = { ...tokens.shared, ...tokens.themes.dark };
  const light: Record<string, string> = tokens.themes.light;
  const keys = new Set(references(styles));
  for (const key of keys) {
    if (dark[key] === undefined) throw new Error(`Unknown startup token ${key}`);
    for (const referenced of references(`${dark[key]} ${light[key] ?? ""}`)) keys.add(referenced);
  }
  const variables = (values: Record<string, string>) =>
    [...keys]
      .flatMap((key) => (values[key] === undefined ? [] : [`--motion-${key}:${values[key]};`]))
      .join("");
  return `${scope}{${variables(dark)}}\n[data-theme="light"] ${scope}{${variables(light)}}\n${styles}`;
}
