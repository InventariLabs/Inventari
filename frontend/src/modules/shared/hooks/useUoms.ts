import { useQuery } from "@tanstack/react-query";
import { uomsApi } from "@/lib/api/admin";
import { queryKeys } from "@/hooks/queries/keys";
import type { Uom, UomCategory } from "@/types";

/** All UoM categories with their UoMs. */
export function useUoms() {
  return useQuery<UomCategory[]>({
    queryKey: queryKeys.uoms.categories,
    queryFn: () => uomsApi.getCategories(),
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes – UoMs rarely change
    gcTime: 10 * 60 * 1000,
  });
}

/** Flat list of all UoMs. Use `useUoms()` for the category-grouped view. */
export function useFlatUoms() {
  return useQuery<Uom[]>({
    queryKey: queryKeys.uoms.all,
    queryFn: () => uomsApi.getAll(),
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * The UoM itself, so callers can use its `factor` for conversions instead of
 * guessing from the symbol.
 */
export function findUom(
  categories: UomCategory[] | undefined,
  uomId: string | null | undefined,
): Uom | null {
  if (!categories || !uomId) return null;
  for (const cat of categories) {
    const found = cat.uoms?.find((u) => u.id === uomId);
    if (found) return found;
  }
  return null;
}

/** The same, off the flat list `useFlatUoms` answers with. */
export function findFlatUom(
  uoms: Uom[] | undefined,
  uomId: string | null | undefined,
): Uom | null {
  return uoms?.find((uom) => uom.id === uomId) ?? null;
}

/** The category name of a unit. */
export function getUomCategoryName(
  categories: UomCategory[] | undefined,
  uomId: string | null | undefined,
): string | null {
  if (!categories || !uomId) return null;
  for (const cat of categories) {
    if (cat.uoms?.some((u) => u.id === uomId)) {
      return cat.name;
    }
  }
  return null;
}

/** The UoM categories whose quantity is itself a weight or a volume. */
const CONTINUOUS_UOM_CATEGORIES = ["Weight", "Volume"];

/**
 * Whether a category is Weight or Volume: a row counted in one already says its
 * weight or volume in the quantity.
 */
export function isContinuousUomCategory(
  name: string | null | undefined,
): boolean {
  return name != null && CONTINUOUS_UOM_CATEGORIES.includes(name);
}

/**
 * Whether a unit is a Weight or Volume one. If so, `quantity` is the weight or
 * volume and the separate `weight` field should be hidden.
 */
export function isContinuousUom(
  categories: UomCategory[] | undefined,
  uomId: string | null | undefined,
): boolean {
  return isContinuousUomCategory(getUomCategoryName(categories, uomId));
}

/**
 * The categories a product is counted in: one piece, or one bulk package. The
 * names are the contract with the seeded units.
 */
const PACKAGE_UOM_CATEGORIES = ["Pack", "Can", "Bottle", "Box", "Bag"];
const COUNTED_UOM_CATEGORIES = ["Unit", ...PACKAGE_UOM_CATEGORIES];

/** Whether a category name is a bulk package (pack, can, bottle, box, bag). */
export function isPackageCategory(name: string | null | undefined): boolean {
  return name != null && PACKAGE_UOM_CATEGORIES.includes(name);
}

/**
 * Whether a unit is counted (a piece or a bulk package) rather than measured.
 *
 * A counted unit has no scale of its own, so a line in g/ml meets it only
 * through the product card's weight or volume per unit (ADR-015). For measured
 * goods (Weight, Volume, Length) that per-unit measure is not the way to
 * another scale.
 */
export function isCountedUom(
  categories: UomCategory[] | undefined,
  uomId: string | null | undefined,
): boolean {
  const name = getUomCategoryName(categories, uomId);
  return name !== null && COUNTED_UOM_CATEGORIES.includes(name);
}
