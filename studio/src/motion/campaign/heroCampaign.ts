import { useMemo } from "react";
import { blackFridayHeroActive, readBlackFridayCountdown } from "./campaignWindow";
import { campaignPricingUrl } from "../runtime/legacyPricingLinks";
import { campaignPlacement, useHostedCampaign } from "./hostedCampaign";

export function useHeroCampaignClock() {
  const hosted = useHostedCampaign(campaignPlacement.hero);
  return useMemo(
    () =>
      hosted
        ? {
            active: () => hosted.time() < hosted.end,
            countdown: () => readBlackFridayCountdown(hosted.time(), hosted.countdownEnd),
          }
        : { active: blackFridayHeroActive, countdown: readBlackFridayCountdown },
    [hosted],
  );
}

export function useHeroPricingLink(locale: string, entryId: string) {
  const hosted = useHostedCampaign(campaignPlacement.hero);
  return () =>
    campaignPricingUrl(
      locale,
      "openmotion_bf_hero",
      entryId,
      new Date(),
      hosted ? true : undefined,
      hosted?.href,
    );
}
