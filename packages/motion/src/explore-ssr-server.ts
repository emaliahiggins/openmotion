import { publicCatalogCards } from "./explore-ssr-data";

export { View } from "./explore-ssr-view";

export async function load({
  locale,
  fetchData,
}: {
  locale: string;
  fetchData(name: string, query?: URLSearchParams): Promise<unknown>;
}) {
  return publicCatalogCards(
    await fetchData(
      "catalog",
      new URLSearchParams({
        category: "all",
        covered: "true",
        limit: "4",
        locale,
      }),
    ),
  );
}
