import { useLocationOffer } from "@/module-sdk";
import type { LocationScope } from "@/module-sdk";

/**
 * A stock flow offers only what may hold stock, never a module's location (the Storages
 * tab alone would show it, or it could be a server rack), whatever the organization
 * mixes into its lists. The place the form arrived holding (`keepId`) is still offered,
 * so opening a record never silently clears it; the form checks that itself.
 */
export const QUICK_ADD_STORAGE_SCOPE: LocationScope = { purpose: "stock" };

/**
 * Whether the quick-add form has anywhere to put a product, and why not, asked of the
 * endpoint as a count since the picker searches the places. "Hidden" means a location
 * the picker would offer and the policy holds back, never a virtual or archived one. A
 * stock flow never gets that reason: module places stay out whatever the switch says,
 * so it reads "nothing to offer" and the way out, creating a location, works.
 */
export function useQuickAddStorages() {
  const offer = useLocationOffer(QUICK_ADD_STORAGE_SCOPE);
  return {
    /** `true` when there is no place at all; `undefined` while unknown. */
    noStorages: offer.total === undefined ? undefined : offer.total === 0,
    hasHidden: offer.emptyReason === "module-data-hidden",
    isError: offer.isError,
    error: offer.error,
    refetch: offer.refetch,
  };
}
