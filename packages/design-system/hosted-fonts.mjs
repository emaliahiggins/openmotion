import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postcss from "postcss";

const source = (file) => new URL(file, import.meta.url);
const fontStyles = source("fonts.css");
const tokenFile = source("tokens.json");
const entry = "virtual:openmotion-hosted-fonts";
const stylesheet = entry + ".css";
const stylesheetId = fileURLToPath(source("hosted-fonts.generated.css"));

export const hostedFontRoles = [
  { token: "font-mono", variable: "--om-hosted-font-mono", license: "IBM-Plex-Mono-OFL.txt" },
  {
    token: "font-campaign-display",
    variable: "--om-hosted-font-display",
    license: "Instrument-Serif-OFL.txt",
  },
];

const unquote = (value) => value?.trim().replace(/^["']|["']$/gu, "");

export function readHostedFonts() {
  const { shared } = JSON.parse(readFileSync(tokenFile, "utf8"));
  const aliases = hostedFontRoles.map(({ token, variable }) => {
    const stack = shared[token];
    const [primary, ...fallbacks] = stack.split(",");
    const original = unquote(primary);
    const family = `OpenMotion ${original}`;
    return { original, family, variable, stack: [JSON.stringify(family), ...fallbacks].join(",") };
  });
  const faces = [];
  const root = postcss.parse(readFileSync(fontStyles, "utf8"));
  root.walkAtRules("font-face", (rule) => {
    const declarations = new Map();
    rule.walkDecls(({ prop, value }) => {
      declarations.set(prop, value);
    });
    const alias = aliases.find(
      ({ original }) => original === unquote(declarations.get("font-family")),
    );
    if (!alias) return;
    const asset = declarations
      .get("src")
      ?.match(/url\(\s*["']?\.\/fonts\/([^"'\s)]+\.woff2)["']?\s*\)/u)?.[1];
    if (!asset) throw new Error(`Missing local WOFF2 for ${alias.original}`);
    const descriptors = {
      weight: declarations.get("font-weight"),
      style: declarations.get("font-style"),
      display: declarations.get("font-display"),
    };
    faces.push({ asset, family: alias.family, descriptors });
  });
  for (const alias of aliases) {
    if (!faces.some(({ family }) => family === alias.family)) {
      throw new Error(`Missing font faces for ${alias.original}`);
    }
  }
  return { aliases, faces };
}

export function hostedFontNotice() {
  const licenses = hostedFontRoles.map(({ license }) =>
    readFileSync(source(`fonts/${license}`), "utf8").trim(),
  );
  return `/*!\n${licenses.join("\n\n")}\n*/\n`;
}

export function hostedFontStyles(aliases) {
  const properties = aliases.map(({ variable, stack }) => `  ${variable}: ${stack};`);
  return `[data-od-product="motion"] {\n${properties.join("\n")}\n}\n`;
}

export function hostedFontsPlugin() {
  return {
    name: "motion:design-system-hosted-fonts",
    resolveId(id) {
      if (id === stylesheet) return stylesheetId;
      if (id === entry) return "\0" + entry;
    },
    load(id) {
      if (id !== stylesheetId && id !== "\0" + entry) return;
      this.addWatchFile(fileURLToPath(fontStyles));
      this.addWatchFile(fileURLToPath(tokenFile));
      const { aliases, faces } = readHostedFonts();
      if (id === stylesheetId) return hostedFontStyles(aliases);
      const imports = faces.map(
        ({ asset }, index) =>
          `import font${index} from ${JSON.stringify("/design-system/fonts/" + asset + "?url")};`,
      );
      const values = faces.map(
        ({ family, descriptors }, index) =>
          `{ family: ${JSON.stringify(family)}, url: font${index}, descriptors: ${JSON.stringify(descriptors)} }`,
      );
      return [
        `import ${JSON.stringify(stylesheet)};`,
        ...imports,
        `export const faces = [${values.join(",")}];`,
      ].join("\n");
    },
  };
}
