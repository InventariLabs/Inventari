import { api } from "@/lib/api/client";
import type { components } from "@/types/api-generated";
import type {
  ProductionOrder,
  ProductionOrderCreate,
  RecipeCatalogItem,
  RecipeCatalogResponse,
} from "../types/maker";

/**
 * The bridge from a culinary recipe to production: "Cook a batch for stock"
 * creates a snapshot maker recipe (one-way, frozen) and a DRAFT production
 * order. The sheet is this module's, contributed to the recipe page through the
 * `recipe_cook_for_stock` slot.
 */

export interface MakerRecipeFromCulinary {
  /** Stamped as source_recipe_id (plain UUID, no FK). */
  source_recipe_id: string;
  /** The product made: one of these two. */
  output_template_id?: string;
  new_output?: components["schemas"]["BridgeOutputProduct"];
  /** The draft run to plan in the same request. */
  run?: components["schemas"]["BridgeRun"];
  /** Both default to the culinary recipe's values. */
  name?: string;
  batch_yield_qty?: string;
  batch_yield_uom_id?: string | null;
}

/**
 * The maker recipe a bridge call answers. `created` says whether this call made
 * it: the endpoint is idempotent, and a caller cleaning up an abandoned bridge
 * must not delete a record it did not make.
 */
export type MakerRecipeBridgeResult = components["schemas"]["RecipeBridgeRead"];

/**
 * Create the maker recipe snapshot of a culinary recipe, or reuse it
 * (idempotent per output × source pair).
 */
export async function createMakerRecipeFromCulinary(
  data: MakerRecipeFromCulinary,
): Promise<MakerRecipeBridgeResult> {
  const response = await api.post<MakerRecipeBridgeResult>(
    "/maker/recipes/from-recipe",
    data,
  );
  return response.data;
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

/**
 * Delete a snapshot the bridge created and nobody adopted, with its product
 * when the bridge created that too. The backend refuses to delete a recipe a
 * production order references.
 */
export async function discardBridgeRecipe(
  recipeId: string,
  withOutput: boolean,
): Promise<void> {
  await api.delete(`/maker/recipes/${recipeId}`, {
    params: { discard_output: withOutput },
  });
}

export async function createProductionOrderFromBridge(
  data: ProductionOrderCreate,
): Promise<ProductionOrder> {
  const response = await api.post<ProductionOrder>(
    "/maker/production/orders",
    data,
  );
  return response.data;
}
