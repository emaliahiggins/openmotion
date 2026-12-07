import { useEffect, useRef } from "react";
import {
  BLACK_FRIDAY_CAMPAIGN,
  useBlackFridayActive,
  useModelHubCampaignEntry,
} from "../motion/campaign";
import { reportHubHeaderBannerView, reportHubPageView } from "../motion/exploreTracking";
import { FableModelHubView, type FableModelHubViewProps } from "./FableModelHubView";
import { FABLE_5_2_HUB_ID } from "../motion/modelHubMeta";
import { findModelHub } from "../motion/modelHubs";
import { useAccountSummary } from "../motion/sessionSdk";

type FableModelHubProps = Omit<
  FableModelHubViewProps,
  "hub" | "signedIn" | "bfEntryId" | "onRotateBfEntryId"
> & {
  hasProject?: boolean;
};

export function FableModelHub({ hasProject = false, ...props }: FableModelHubProps) {
  const hub = findModelHub(FABLE_5_2_HUB_ID)!;
  const { account, error } = useAccountSummary();
  const accountKnown = account !== null || error;
  const signedIn = account?.state === "signed-in";
  const campaignActive = useBlackFridayActive();
  const [entryId, rotateEntryId] = useModelHubCampaignEntry();
  const viewed = useRef(false);
  const campaignViewed = useRef(false);
  useEffect(() => {
    if (!accountKnown || viewed.current) return;
    viewed.current = true;
    reportHubPageView(hub.id, hasProject, signedIn);
  }, [hub.id, hasProject, accountKnown, signedIn]);

  useEffect(() => {
    if (!accountKnown || !campaignActive || campaignViewed.current) return;
    campaignViewed.current = true;
    reportHubHeaderBannerView(hub.id, {
      hookId: "bf_hub",
      campaignId: BLACK_FRIDAY_CAMPAIGN,
      entryId,
      signedIn,
    });
  }, [hub.id, accountKnown, campaignActive, entryId, signedIn]);

  return (
    <FableModelHubView
      {...props}
      hub={hub}
      signedIn={signedIn}
      bfEntryId={entryId}
      onRotateBfEntryId={rotateEntryId}
    />
  );
}
