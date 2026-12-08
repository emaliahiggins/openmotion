import { gameCatalogGenre, type GameCard } from "../../../shared/game-contract";
import { catalogGenreLabels } from "./gameCatalog";
import { useI18n } from "@/shell/i18n";
import { settingLabels, styleLabels, type GameCardWithMeta } from "./gameAssetsData";

export const pending = (game: GameCard) =>
  game.source === "mine" && (game.status === "draft" || game.status === "building");

/** A game's own translation of a text field, falling back to the English original. */
export const localized = (
  game: GameCardWithMeta,
  field: "description" | "controls",
  locale: string,
) => game.i18n?.[locale]?.[field] ?? game[field];

/** Drafts started from options alone carry the composed English brief as their title; show the picked options instead. */
export function useGameTitle() {
  const { t, locale } = useI18n();
  return (game: GameCardWithMeta) =>
    game.i18n?.[locale]?.title
      ? game.i18n[locale]!.title!
      : game.source === "mine" &&
          /^Make an original game in the spirit of "([^"]+)"/.test(game.title)
        ? t("Make one like this") + " · " + /"([^"]+)"/.exec(game.title)![1]
        : game.source === "mine" && /\b(style|setting)\b|with multiplayer/.test(game.title)
          ? [
              game.setting && t(settingLabels[game.setting] ?? game.setting),
              game.style && t(styleLabels[game.style] ?? game.style),
              t(catalogGenreLabels[gameCatalogGenre(game)]),
              game.multiplayer && t("Multiplayer"),
            ]
              .filter(Boolean)
              .join(" · ")
          : game.title;
}

export const statusLabels: Partial<Record<GameCard["status"], string>> = {
  draft: "Waiting for your Agent",
  building: "Agent is running",
  ready: "Ready to publish",
  failed: "Not finished",
};
