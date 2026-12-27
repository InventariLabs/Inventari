import { api } from "@/lib/api/client";
import type {
  MissingIngredient,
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
  output_template_id: string;
  /** Both default to the culinary recipe's values. */
  name?: string;
  batch_yield_qty?: string;
  batch_yield_uom_id?: string | null;
}

/** Maker recipe detail subset consumed by the bridge flow. */
export interface MakerRecipeBridgeResult {
  id: string;
  name: string;
  output_template_id: string;
  source_recipe_id: string | null;
  lines: Array<{ id: string }>;
  /** The ingredients that name no product, so have no line. */
  missing_ingredients?: MissingIngredient[];
  /**
   * Whether this call created the snapshot. The endpoint is idempotent, and a
   * caller cleaning up an abandoned bridge must not delete a record it did not
   * make.
   */
  created: boolean;
}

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
 * Delete a snapshot the bridge created and nobody adopted. The backend refuses
 * to delete a recipe a production order references.
 */
export async function discardBridgeRecipe(recipeId: string): Promise<void> {
  await api.delete(`/maker/recipes/${recipeId}`);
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
