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
 * Whether any of these products counts as food: the product form offers it an
 * expiry date (`computeFieldDefinitions`), and a category, a scanned food code
 * or the location's list is what says so. A product none of them speaks of
 * does not count, although its form offers every field.
 *
 * `undefined` while the answer is being read. A failed read counts as food,
 * so that nothing a food product must show goes missing with it.
 */
export function useCountsAsFood(subjects: FoodSubject[]): boolean | undefined {
  const profileContext = useProfileContext();
  const categories = useAllCategories();
  const places = useLocationsById(subjects.map((s) => s.locationId));

  if (categories.isError || places.isError) return true;
  if (categories.isLoading || places.isLoading || places.isPlaceholderData) {
    return undefined;
  }

  return subjects.some(({ categoryId, locationId, scannedAsFood }) => {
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
  });
}
