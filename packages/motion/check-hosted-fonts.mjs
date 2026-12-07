import assert from "node:assert/strict";
import { basename } from "node:path";

export const hostedFontFiles = [
  "IBMPlexMono-Regular.woff2",
  "instrument-serif-latin-400-normal.woff2",
  "instrument-serif-latin-400-italic.woff2",
];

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
  assert.match(css, /--motion-hosted-font-mono:\s*"OpenMotion IBM Plex Mono"/u);
  assert.match(css, /--motion-hosted-font-display:\s*"OpenMotion Instrument Serif"/u);
  assert.doesNotMatch(css, /var\(--(?:od|motion)-font-(?:mono|campaign-display)\b/u);
  assert.match(css, /Copyright © 2017 IBM Corp\./u);
  assert.match(css, /Copyright 2022 The Instrument Serif Project Authors/u);
  assert.equal([...css.matchAll(/SIL OPEN FONT LICENSE Version 1\.1/gu)].length, 2);
}
