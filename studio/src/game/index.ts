export { GameAssetsShelf, GameAssetsView, useMyGames } from "./GameAssetsSection";
export { McpGameStudioLink } from "./McpGameStudioLink";
export { fableGameHub } from "./fableGameHub";

export const loadGameStudio = () =>
  import("./GameStudio").then(({ GameStudio }) => ({ default: GameStudio }));

export const loadSuperAgentPromptPage = () =>
  import("./SuperAgentPromptPage").then(({ SuperAgentPromptPage }) => ({
    default: SuperAgentPromptPage,
  }));

export const loadFableModelHub = () =>
  import("./FableModelHub").then(({ FableModelHub }) => ({ default: FableModelHub }));

export const loadExploreFableSpotlight = () => import("./ExploreFableSpotlight");
