import { api } from "@/lib/api/client";
import { extractApiErrorDetail } from "@/lib/errors";
import type { components } from "@/types/api-generated";
import type {
  MissingIngredient,
  RecipeCatalogItem,
  RecipeCatalogResponse,
} from "../types/maker";

/**
 * The bridge from a culinary recipe to production: "Cook a batch for stock"
 * creates a snapshot maker recipe (one-way, frozen) and a DRAFT production
 * order. The sheet is this module's, contributed to the recipe page through the
 * `recipe_cook_for_stock` slot.
 */

export type BatchFromCulinary =
  components["schemas"]["RecipeFromCulinaryCreate"] & {
    run: components["schemas"]["BridgeRun"];
  };

export type MissingAnswer = components["schemas"]["MissingIngredientAnswer"];

/** The run was planned, or the ingredients still missing are to be read first. */
export type BatchOutcome =
  { orderId: string } | { orderId: null; missing: MissingIngredient[] };

function missingOf(err: unknown): MissingIngredient[] | null {
  const detail = extractApiErrorDetail(err) as
    { error?: string; missing_ingredients?: MissingIngredient[] } | undefined;
  return detail?.error === "missing_ingredients"
    ? (detail.missing_ingredients ?? [])
    : null;
}

/**
 * Plan a run of a culinary recipe. The production recipe, the products typed as
 * new, the answers to missing ingredients and the run are saved together: until
 * the run is planned the server keeps nothing, so a sheet left at any moment,
 * by a reload too, has nothing to clean up.
 */
export async function planBatchFromCulinary(
  data: BatchFromCulinary,
): Promise<BatchOutcome> {
  try {
    const response = await api.post<components["schemas"]["RecipeBridgeRead"]>(
      "/maker/recipes/from-recipe",
      data,
    );
    // A request with a run is answered with its order.
    return { orderId: response.data.order_id! };
  } catch (err) {
    const missing = missingOf(err);
    if (missing) return { orderId: null, missing };
    throw err;
  }
}

/**
 * The production recipe already made from this culinary recipe for this
 * product, or null.
 */
export async function findBridgedRecipe(
  outputTemplateId: string,
  sourceRecipeId: string,
): Promise<RecipeCatalogItem | null> {
  const response = await api.get<RecipeCatalogResponse>("/maker/recipes", {
    params: { output_template_id: outputTemplateId, limit: 200 },
  });
  return (
    response.data.items.find(
      (item) => item.source_recipe_id === sourceRecipeId,
    ) ?? null
  );
}
