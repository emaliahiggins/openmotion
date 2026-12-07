import { useShellSdk } from "@opendesignai/shell-sdk/react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { BLACK_FRIDAY_CAMPAIGN } from "./campaignWindow";

export const campaignPlacement = {
  banner: "motion:banner",
  modal: "motion:launchModal",
  hero: "motion:explore.hero",
  hub: "motion:modelHub.promo",
  upgrade: "motion:studio.upgrade",
} as const;

type PlacementName = (typeof campaignPlacement)[keyof typeof campaignPlacement];
type Placement = {
  campaignId: string;
  placement: string;
  endsAt: string;
  countdownEndsAt?: string;
  href?: string;
};
type HostedPlacement = {
  href: string;
  time(): number;
  end: number;
  countdownEnd: number;
};
type CampaignState = Map<string, HostedPlacement>;

const empty: CampaignState = new Map();
const HostedCampaign = createContext<CampaignState | undefined>(undefined);
const maxDelay = 2 ** 31 - 1;

export function HostedCampaignProvider({ children }: { children: ReactNode }) {
  const sdk = useShellSdk();
  const bridge = sdk?.available("campaigns@1") ? sdk.bridge : undefined;
  const [snapshot, setSnapshot] = useState(empty);
  useEffect(() => {
    if (!bridge) return;
    let generation = 0;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const publish = (placements: CampaignState) => {
      clearTimeout(expiry);
      const active: CampaignState = new Map();
      let nextExpiry = Infinity;
      for (const [name, slot] of placements) {
        const remaining = slot.end - slot.time();
        if (!(remaining > 0)) continue;
        active.set(name, slot);
        nextExpiry = Math.min(nextExpiry, remaining);
      }
      setSnapshot(active);
      if (Number.isFinite(nextExpiry)) {
        expiry = setTimeout(() => publish(active), Math.min(maxDelay, Math.ceil(nextExpiry)));
      }
    };
    const refresh = async () => {
      const current = ++generation;
      const result = await bridge.invoke<{ serverTime: string; placements: Placement[] }>(
        "campaigns@1",
        "list",
      );
      if (current !== generation || !result.ok) return;
      const { serverTime, placements } = result.data;
      const clockOffset = Date.parse(serverTime) - Date.now();
      const time = () => Date.now() + clockOffset;
      const next: CampaignState = new Map();
      for (const slot of placements) {
        if (slot.campaignId !== BLACK_FRIDAY_CAMPAIGN || !slot.href) continue;
        next.set(slot.placement, {
          href: slot.href,
          time,
          end: Date.parse(slot.endsAt),
          countdownEnd: Date.parse(slot.countdownEndsAt ?? slot.endsAt),
        });
      }
      publish(next);
    };
    const unsubscribe = bridge.subscribe("campaigns@1", "changed", refresh);
    void refresh();
    return () => {
      ++generation;
      clearTimeout(expiry);
      unsubscribe();
    };
  }, [bridge]);
  return (
    <HostedCampaign.Provider value={bridge ? snapshot : empty}>{children}</HostedCampaign.Provider>
  );
}

export function useHostedCampaign(name: PlacementName) {
  const snapshot = useContext(HostedCampaign);
  if (!snapshot) return undefined;
  const slot = snapshot.get(name);
  return slot && slot.time() < slot.end ? slot : null;
}
