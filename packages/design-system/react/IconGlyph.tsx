import { useEffect, useState } from "react";
import sprite from "../icons.svg?raw";

function glyphEntries(source: string) {
  return Array.from(
    source.matchAll(/<symbol\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/symbol>/g),
    ([, id, markup]) => [id, { __html: markup }] as const,
  );
}

const glyphs = new Map(glyphEntries(sprite));
let partial = sprite.startsWith("<!-- partial -->");
let pending: Promise<void> | undefined;

export function preloadIconGlyphs(): Promise<void> {
  if (!partial) return Promise.resolve();
  return (pending ??= import("./deferredGlyphs")
    .then(({ default: remaining }) => {
      for (const [id, markup] of glyphEntries(remaining)) glyphs.set(id, markup);
      partial = false;
    })
    .catch((error: unknown) => {
      pending = undefined;
      throw error;
    }));
}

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
  if (partial && !glyphs.has(id)) return <DeferredGlyph id={id} />;
  return <g dangerouslySetInnerHTML={glyphs.get(id) ?? glyphs.get("ri-question-line")} />;
}
