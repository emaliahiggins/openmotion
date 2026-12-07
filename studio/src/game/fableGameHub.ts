import castleValleyPoster from "./community/omw-castle-valley.jpg?no-inline";
import {
  FABLE_5_2_HUB_ID,
  MODEL_HUB_LATEST_MODELS,
  MODEL_HUB_MATCHERS,
} from "../motion/modelHubMeta";
import type { ModelHub } from "../motion/modelHubs";

export const fableGameHub: ModelHub = {
  id: FABLE_5_2_HUB_ID,
  kind: "game",
  title: "Claude Fable 5.2",
  modelName: "Claude Fable 5.2",
  latestModel: MODEL_HUB_LATEST_MODELS["fable-5-2"],
  vendor: "Anthropic",
  eyebrow: "New model",

  summary:
    "Turn one prompt into a playable 3D or web game. Try real games built with Fable 5.2 below, or start making your own.",

  poster: castleValleyPoster,
  provider: "opendesign",
  modelPattern: MODEL_HUB_MATCHERS["fable-5-2"].modelPattern,
  companionPattern: /claude|sonnet|opus/i,
  primaryCta: "Build with Fable 5.2",
  highlights: [
    "One-prompt 3D & web games",
    "Play right in your browser",
    "One-click remix any game",
  ],
  videos: [],
};
