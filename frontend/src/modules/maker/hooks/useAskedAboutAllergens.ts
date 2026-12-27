import { useFoodRule, type FoodSubject } from "@/modules/inventory/moduleApi";
import type { LabelFiling } from "@/modules/maker/types/maker";

/** A product with how it, and every product it goes into, is filed. */
export interface LabelSubject {
  own: FoodSubject[];
  usedIn: LabelFiling[];
}

/** Either is enough: a category that is not food does not speak for a place
 * that tracks food, nor the other way round. */
const subjectsOf = ({ own, usedIn }: LabelSubject): FoodSubject[] => [
  ...own,
  ...usedIn.flatMap((use) => [
    { categoryId: use.category_id, locationId: use.location_id },
    { categoryId: use.category_id },
  ]),
];

/**
 * Whether a product is asked about its allergens: it counts as food, or goes
 * into something that does. A product under no category says nothing about
 * itself, so going into a recipe is enough for it, and for whatever goes into
 * it.
 *
 * The product's card and a recipe's label share this answer, so what the label
 * names as not checked has a card that can be answered. `undefined` while what
 * decides is being read.
 */
export function useAskedAboutAllergens(
  products: LabelSubject[],
): ((product: LabelSubject) => boolean) | undefined {
  const countsAsFood = useFoodRule(products.flatMap(subjectsOf));
  return (
    countsAsFood &&
    ((product) =>
      product.usedIn.some((use) => !use.category_id) ||
      (product.usedIn.length > 0 &&
        product.own.some((subject) => !subject.categoryId)) ||
      subjectsOf(product).some(countsAsFood))
  );
}
