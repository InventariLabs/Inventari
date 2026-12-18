import type { RecipeCatalogItem } from "@/modules/maker/types/maker";

/**
 * The products that have more than one recipe among those listed. "Main"
 * says something only beside a second recipe of the same product: on a
 * product with one it is a word a newcomer stops at for nothing.
 */
export function productsWithSeveralRecipes(
  recipes: RecipeCatalogItem[],
): Set<string> {
  const seen = new Set<string>();
  const several = new Set<string>();
  for (const recipe of recipes) {
    if (seen.has(recipe.output_template_id)) {
      several.add(recipe.output_template_id);
    }
    seen.add(recipe.output_template_id);
  }
  return several;
}
