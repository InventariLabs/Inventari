import {
  useSlotContributions,
  type PartnerTab,
  type SlotContribution,
} from "@/module-sdk";

export type PartnerTabContribution = SlotContribution & { tab: PartnerTab };

/**
 * The tabs enabled modules put on the partner page, in `priority` order, for the
 * signed-in role. A contribution without a tab is left out.
 */
export function usePartnerTabs(): PartnerTabContribution[] {
  return useSlotContributions("partner_tab").filter(
    (c): c is PartnerTabContribution => c.tab !== undefined,
  );
}
