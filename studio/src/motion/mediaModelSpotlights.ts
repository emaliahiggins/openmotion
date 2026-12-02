import { MODEL_HUB_LATEST_MODELS } from './modelHubMeta';
import seedancePoster from './model-hubs/seedance-2-5/hero.webp?no-inline';
import gptImagePoster from './model-hubs/gpt-image-2-6/hero.webp?no-inline';

export const seedanceSpotlight = {
  id: 'seedance-2-5', latestModel: MODEL_HUB_LATEST_MODELS['seedance-2-5'], poster: seedancePoster,
};

export const gptImageSpotlight = {
  id: 'gpt-image-2-6', latestModel: MODEL_HUB_LATEST_MODELS['gpt-image-2-6'], poster: gptImagePoster,
};
