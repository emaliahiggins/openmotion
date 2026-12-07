import { isPlainObject, type JsonValue } from "@opendesignai/contracts";

export type ExploreCard = {
  id: string;
  title: string;
  poster: string | null;
};

export function exploreCards(data: unknown): ExploreCard[] {
  if (!Array.isArray(data)) return [];
  return (data as unknown[]).slice(0, 4).flatMap((item) => {
    if (!isPlainObject(item) || typeof item.id !== "string" || typeof item.title !== "string")
      return [];
    return [
      { id: item.id, title: item.title, poster: publicPoster(item.posterUrl ?? item.poster) },
    ];
  });
}

export function publicCatalogCards(page: unknown): JsonValue {
  if (!isPlainObject(page) || page.catalogReady === false) throw new Error("Catalog unavailable");
  const cards = exploreCards(page.items);
  if (!cards.length) throw new Error("Catalog is empty");
  return cards;
}

function publicPoster(value: unknown) {
  if (typeof value !== "string") return null;
  if (/^\/api\/templates\/[\w%-]+\/poster$/u.test(value)) return value;
  const url = URL.parse(value);
  return url?.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash
    ? url.href
    : null;
}
