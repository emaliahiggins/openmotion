import { useEffect, useState } from "react";
import sprite from "../icons.svg?raw";
import { createGlyphRegistry } from "./glyphRegistry";

const glyphs = createGlyphRegistry(sprite, () =>
  import("./deferredGlyphs").then(({ default: remaining }) => remaining),
);

export const preloadIconGlyphs = glyphs.preload;

function DeferredGlyph({ id }: { id: string }) {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    let active = true;
    void preloadIconGlyphs().then(
      () => {
        if (active) setSettled(true);
      },
      () => {
        if (active) setSettled(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  return (
    <g
      dangerouslySetInnerHTML={
        glyphs.get(id) ?? (settled ? glyphs.get("ri-question-line") : undefined)
      }
    />
  );
}

export function IconGlyph({ id }: { id: string }) {
  if (glyphs.needsLoad(id)) return <DeferredGlyph id={id} />;
  return <g dangerouslySetInnerHTML={glyphs.get(id) ?? glyphs.get("ri-question-line")} />;
}
