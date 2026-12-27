import { useLocationsById } from "@/module-sdk";
import { useAllCategories } from "@/modules/shared/hooks/useCategories";
import {
  computeFieldDefinitions,
  trackedFieldKeys,
} from "./computeFieldDefinitions";
import { useProfileContext } from "./useFieldDefinitions";

/** What a product says of itself: where it is filed and where it stands. */
export interface FoodSubject {
  categoryId?: string | null;
  locationId?: string | null;
  /** The food database recognised its barcode. */
  scannedAsFood?: boolean;
}

/**
 * Whether a product counts as food, by the rule under which its form offers an expiry
 * date (`computeFieldDefinitions`): its category, a scanned food code or its location's
 * list says so. One that none speaks of does not count, although its form offers every
 * field. Answers for the given products only; `undefined` while their places load;
 * after a failed read everything counts, so nothing a food product must show goes
 * missing.
 */
export function useFoodRule(
  subjects: FoodSubject[],
): ((subject: FoodSubject) => boolean) | undefined {
  const profileContext = useProfileContext();
  const categories = useAllCategories();
  const places = useLocationsById(subjects.map((s) => s.locationId));

  if (categories.isError || places.isError) return () => true;
  if (categories.isLoading || places.isLoading || places.isPlaceholderData) {
    return undefined;
  }

  return ({ categoryId, locationId, scannedAsFood }) => {
    const selectedStorage = places.byId.get(locationId ?? "");
    const expiry = computeFieldDefinitions({
      selectedCategory: categories.data?.find((c) => c.id === categoryId),
      selectedStorage,
      uomCategoryName: null,
      scannedAsFood,
      profileContext,
    }).find((field) => field.key === "expiry_date");
    const spokenOf =
      Boolean(categoryId) ||
      Boolean(scannedAsFood) ||
      trackedFieldKeys(selectedStorage).includes("expiry_date");
    return expiry?.visible !== false && spokenOf;
  };
}

/** Whether this product counts as food by `useFoodRule`; `undefined` while
 *  the answer is being read. */
export function useCountsAsFood(subject: FoodSubject): boolean | undefined {
  return useFoodRule([subject])?.(subject);
}
