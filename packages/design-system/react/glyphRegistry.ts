function glyphEntries(source: string) {
  return Array.from(
    source.matchAll(/<symbol\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/symbol>/g),
    ([, id, markup]) => [id, { __html: markup }] as const,
  );
}

export function createGlyphRegistry(sprite: string, loadRemaining: () => Promise<string>) {
  const glyphs = new Map(glyphEntries(sprite));
  let partial = sprite.startsWith("<!-- partial -->");
  let pending: Promise<void> | undefined;
  return {
    get: (id: string) => glyphs.get(id),
    needsLoad: (id: string) => partial && !glyphs.has(id),
    preload(): Promise<void> {
      if (!partial) return Promise.resolve();
      return (pending ??= loadRemaining()
        .then((remaining) => {
          for (const [id, markup] of glyphEntries(remaining)) glyphs.set(id, markup);
          partial = false;
        })
        .catch((error: unknown) => {
          pending = undefined;
          throw error;
        }));
    },
  };
}
