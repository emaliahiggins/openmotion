import assert from "node:assert/strict";
import { basename } from "node:path";
import { hostedFontNotice, readHostedFonts } from "../design-system/hosted-fonts.mjs";

const { aliases, faces } = readHostedFonts();
export const hostedFontFiles = faces.map(({ asset }) => asset);

export function assertHostedFontOutput(files, readOutput) {
  const scripts = files.filter((file) => file.endsWith(".js")).map(readOutput);
  for (const font of hostedFontFiles) {
    const stem = font.slice(0, -".woff2".length);
    const names = files
      .map((file) => basename(file))
      .filter((name) => name === font || (name.startsWith(stem + "-") && name.endsWith(".woff2")));
    assert.equal(names.length, 1, `expected one file for ${font}`);
    assert.ok(
      scripts.some((script) => script.includes(names[0])),
      `missing URL for ${font}`,
    );
  }

  const css = files
    .filter((file) => file.endsWith(".css"))
    .map(readOutput)
    .join("\n");
  const compact = css.replace(/\s+/gu, "");
  for (const { variable, stack } of aliases) {
    assert.ok(
      compact.includes(`${variable}:${stack}`.replace(/\s+/gu, "")),
      `missing stack for ${variable}`,
    );
  }
  assert.doesNotMatch(css, /var\(--(?:od|motion)-font-(?:mono|campaign-display)\b/u);
  assert.ok(css.includes(hostedFontNotice().trim()), "missing hosted font licenses");
}
