import type { MouseEvent } from "react";
import { connectShell } from "@opendesignai/shell-sdk";
import { isDesktopApp } from "@/shell/host";
import { markExternalCheckoutPending as markNativeCheckoutPending } from "./runtime/entitlementModalBus";
import type { EntitlementHookId } from "../../../shared/entitlement-hooks";
import { openBillingCheckout } from "./billingSdk";
import { getShellSdk, isStandaloneSession } from "./sessionSdk";
import { campaignPlacement } from "./campaign/hostedCampaign";

export {
  campaignPricingHref,
  campaignPricingUrl,
  pricingLinkTargetProps,
  REGISTERED_ENTRY_SOURCE,
} from "./runtime/legacyPricingLinks";

export function newCampaignEntryId() {
  return crypto.randomUUID();
}

const hostedPlacements = new Map<EntitlementHookId, string>([
  ["bf_banner", campaignPlacement.banner],
  ["bf_hero", campaignPlacement.hero],
  ["bf_hub", campaignPlacement.hub],
]);

export function openCampaignCheckout(
  event: MouseEvent<HTMLAnchorElement>,
  hookId: EntitlementHookId,
  entryId: string,
  campaignId?: string,
  hostedPlacement = hostedPlacements.get(hookId) ?? hookId,
) {
  const standalone = isStandaloneSession();
  const sdk = getShellSdk();
  const nativeLink =
    !sdk ||
    (!isDesktopApp() &&
      (event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey));
  if (nativeLink) {
    if (standalone) markNativeCheckoutPending(hookId, entryId);
    else if (!event.defaultPrevented && campaignId && sdk) {
      void connectShell(sdk.bridge).then((host) => {
        if (host.available("campaigns@1")) {
          return host.bridge.invoke("campaigns@1", "rememberCheckout", {
            hookId,
            entryId,
            campaignId,
            placement: hostedPlacement,
          });
        }
      });
    }
    return;
  }
  event.preventDefault();
  void openBillingCheckout({
    url: standalone ? event.currentTarget.href : undefined,
    hookId,
    entryId,
    attribution: {
      campaignId,
      placement: standalone ? hookId : hostedPlacement,
    },
  });
}
