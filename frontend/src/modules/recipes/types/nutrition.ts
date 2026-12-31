import type { components } from "@/types/api-generated";

export type RecipeNutrition = components["schemas"]["RecipeNutrition"];

export type CookingHistoryItem = components["schemas"]["CookingHistoryItem"];

export type RecipeCost = components["schemas"]["RecipeCost"];

export type RecipeTagItem = components["schemas"]["RecipeTagItem"];

export type TagMergeRequest = components["schemas"]["TagMergeRequest"];

export type TagMergeResponse = components["schemas"]["TagMergeResponse"];

/**
 * A recipe import request. The contract types `format` a plain string; the
 * import dialog offers the two the server documents, and the server refuses the
 * rest.
 */
export type RecipeImportRequest = components["schemas"]["RecipeImportRequest"];
export type PreviewIngredient = components["schemas"]["PreviewIngredient"];

/** The parsed preview behind the import confirmation. */
export type RecipeImportPreview = components["schemas"]["RecipePreview"];
