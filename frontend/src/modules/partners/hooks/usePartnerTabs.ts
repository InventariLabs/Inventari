import {
  useSlotContributions,
  type PartnerTab,
  type SlotContribution,
} from "@/module-sdk";

export type PartnerTabContribution = SlotContribution & { tab: PartnerTab };

/**
 * The tabs enabled modules put on the partner page, in their `priority`
 * order, for the signed-in role. A contribution that names no tab has
 * nothing to put on the tab bar, so it is left out.
 */
export function usePartnerTabs(): PartnerTabContribution[] {
  return useSlotContributions("partner_tab").filter(
    (c): c is PartnerTabContribution => c.tab !== undefined,
  );
}
