import { FableCollectionSpotlight } from "./FableShowcasePrimitives";
import { reportCreativeClick, reportExploreCollectionBannerView } from "../motion/exploreTracking";
import { FABLE_5_2_HUB_ID } from "../motion/modelHubMeta";

const reportView = () => reportExploreCollectionBannerView(FABLE_5_2_HUB_ID);

export default function ExploreFableSpotlight({
  active,
  onModelHub,
}: {
  active: boolean;
  onModelHub: (id: string) => void;
}) {
  return (
    <FableCollectionSpotlight
      variant="explore"
      active={active}
      onImpression={reportView}
      onOpen={() => {
        reportCreativeClick("explore", "explore_collection", "open_collection", {
          collection: FABLE_5_2_HUB_ID,
        });
        onModelHub(FABLE_5_2_HUB_ID);
      }}
    />
  );
}
