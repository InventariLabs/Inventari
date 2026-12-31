import { prepareImageUpload } from "@/lib/imageUtils";
import { api, getEveryPage } from "@/lib/api/client";
import { LONG_REQUEST_TIMEOUT_MS, writeOnce } from "@/module-sdk";
import { IMAGE_UPLOAD_MAX_BYTES, assertFileSize } from "@/utils/fileValidation";
import type {
  Recipe,
  RecipeDetail,
  RecipeList,
  RecipeCreateInput,
  RecipeUpdate,
  RecipeAvailability,
  PickingStartResponse,
  PickingScanResponse,
  LeftoversRequest,
  LeftoversResponse,
  UndoPickResponse,
} from "@/modules/recipes/types/core";
import type { RecipePlannedMeal } from "@/modules/recipes/types/mealplans";
import type {
  RecipeNutrition,
  CookingHistoryItem,
  RecipeCost,
  RecipeTagItem,
  TagMergeRequest,
  TagMergeResponse,
  RecipeImportRequest,
  RecipeImportPreview,
} from "@/modules/recipes/types/nutrition";
import type { components } from "@/types/api-generated";

type OpenShoppingList = Pick<
  components["schemas"]["ShoppingList"],
  "id" | "name"
>;

export const recipesCoreApi = {
  list: async (params?: {
    search?: string;
    tags?: string;
    is_favorite?: boolean;
    collection_id?: string;
    offset?: number;
    limit?: number;
    sort?: string;
  }): Promise<{ items: RecipeList[]; total: number }> => {
    const response = await api.get<{ items: RecipeList[]; total: number }>(
      "/recipes",
      { params },
    );
    return response.data;
  },

  getAvailable: async (params?: {
    min_match?: number;
    servings?: number;
    tags?: string;
  }): Promise<
    (RecipeList & { match_percentage: number; missing_names: string[] })[]
  > => {
    return getEveryPage<
      RecipeList & { match_percentage: number; missing_names: string[] }
    >("/recipes/available", params);
  },

  getById: async (id: string): Promise<RecipeDetail> => {
    const response = await api.get<RecipeDetail>(`/recipes/${id}`);
    return response.data;
  },

  create: async (data: RecipeCreateInput): Promise<Recipe> => {
    const response = await api.post<Recipe>("/recipes", data);
    return response.data;
  },

  duplicate: async (id: string): Promise<Recipe> => {
    const response = await api.post<Recipe>(`/recipes/${id}/duplicate`);
    return response.data;
  },

  bulkDelete: async (recipeIds: string[]): Promise<{ deleted: number }> => {
    const response = await api.post<{ deleted: number }>(
      "/recipes/bulk-delete",
      { recipe_ids: recipeIds },
    );
    return response.data;
  },

  bulkTag: async (
    recipeIds: string[],
    tags: string[],
  ): Promise<{ updated: number }> => {
    const response = await api.post<{ updated: number }>("/recipes/bulk-tag", {
      recipe_ids: recipeIds,
      tags,
    });
    return response.data;
  },

  update: async (id: string, data: RecipeUpdate): Promise<Recipe> => {
    const response = await api.put<Recipe>(`/recipes/${id}`, data);
    return response.data;
  },

  linkIngredientTemplate: async (
    recipeId: string,
    ingredientId: string,
    templateId: string,
  ): Promise<Recipe> => {
    const response = await api.post<Recipe>(
      `/recipes/${recipeId}/ingredients/${ingredientId}/link-template`,
      { template_id: templateId },
    );
    return response.data;
  },

  delete: async (id: string): Promise<void> => {
    await api.delete(`/recipes/${id}`);
  },

  getPlannedMeals: async (id: string): Promise<RecipePlannedMeal[]> =>
    getEveryPage<RecipePlannedMeal>(`/recipes/${id}/planned`),

  getAvailability: async (
    id: string,
    servings?: number,
  ): Promise<RecipeAvailability> => {
    const response = await api.get<RecipeAvailability>(
      `/recipes/${id}/availability`,
      {
        params: servings ? { servings } : undefined,
      },
    );
    return response.data;
  },

  startPicking: async (
    id: string,
    servings: number = 1,
    mealPlanEntryId?: string,
  ): Promise<PickingStartResponse> => {
    const response = await api.post<PickingStartResponse>(
      `/recipes/${id}/picking/start`,
      { servings, meal_plan_entry_id: mealPlanEntryId },
    );
    return response.data;
  },

  readPicking: async (
    recipeId: string,
    sessionId: string,
  ): Promise<PickingStartResponse> => {
    const response = await api.get<PickingStartResponse>(
      `/recipes/${recipeId}/picking/${sessionId}`,
    );
    return response.data;
  },

  scanPicking: async (
    recipeId: string,
    sessionId: string,
    data: {
      barcode?: string;
      item_id?: string;
      from_checklist?: boolean;
      quantity?: string;
    },
  ): Promise<PickingScanResponse> => {
    // One scan or tap, one key: resent after a lost answer, it picks once.
    return writeOnce.post<PickingScanResponse>(
      `/recipes/${recipeId}/picking/${sessionId}/scan`,
      data,
    );
  },

  putLeftoversAway: async (
    recipeId: string,
    sessionId: string,
    data: LeftoversRequest,
  ): Promise<LeftoversResponse> => {
    // One save, one key: resent after a lost answer, it puts away once.
    return writeOnce.post<LeftoversResponse>(
      `/recipes/${recipeId}/picking/${sessionId}/leftovers`,
      data,
    );
  },

  completePicking: async (
    recipeId: string,
    sessionId: string,
  ): Promise<{ status: "completed" | "cancelled" }> => {
    const response = await api.post(
      `/recipes/${recipeId}/picking/${sessionId}/complete`,
    );
    return response.data;
  },

  cancelPicking: async (recipeId: string, sessionId: string): Promise<void> => {
    await api.delete(`/recipes/${recipeId}/picking/${sessionId}`);
  },

  undoPick: async (
    recipeId: string,
    sessionId: string,
    ingredientId: string,
  ): Promise<UndoPickResponse> => {
    const response = await api.post<UndoPickResponse>(
      `/recipes/${recipeId}/picking/${sessionId}/undo`,
      { ingredient_id: ingredientId },
    );
    return response.data;
  },

  getNutrition: async (
    id: string,
    servings?: number,
  ): Promise<RecipeNutrition> => {
    const response = await api.get<RecipeNutrition>(
      `/recipes/${id}/nutrition`,
      {
        params: servings ? { servings } : undefined,
      },
    );
    return response.data;
  },

  /**
   * The active shopping lists "add to shopping list" can use, newest first: the
   * first is used unless the reader picks another, and with none the server
   * makes one. Read over HTTP, because the shopping lists module is optional
   * and cannot be imported here.
   */
  getOpenShoppingLists: async (): Promise<OpenShoppingList[]> => {
    const response = await api.get<{ items: OpenShoppingList[] }>(
      "/shopping-lists",
      { params: { status: "active", limit: 50 } },
    );
    return response.data.items;
  },

  addToShoppingList: async (
    id: string,
    data: {
      shopping_list_id?: string;
      servings?: number;
      /** Only this ingredient's goods; without it, all the recipe lacks. */
      ingredient_id?: string;
      /** A named substitute to buy for that ingredient, in place of its own. */
      substitute_template_id?: string;
    },
  ): Promise<{
    shopping_list_id: string;
    added_count: number;
    /** Existing open lines whose quantity changed, raised or lowered. */
    changed_count?: number;
    /** Lines already on the list that the recipe needed more of, topped up. */
    raised_count?: number;
    /** Open recipe lines dropped because nothing is short for them. */
    removed_count?: number;
    /** Missing goods left off because the list already carries them. */
    already_listed_count?: number;
    list_name?: string | null;
    /** Lines written that another open list still asks for too. */
    on_other_lists?: { name: string; list_id: string; list_name: string }[];
  }> => {
    const response = await api.post(
      `/recipes/${id}/add-to-shopping-list`,
      data,
    );
    return response.data;
  },

  /** Remembers a product as standing in for this line, in every recipe. */
  nameSubstitute: async (
    id: string,
    ingredientId: string,
    templateId: string,
  ): Promise<void> => {
    await api.post(`/recipes/${id}/ingredients/${ingredientId}/substitutes`, {
      template_id: templateId,
    });
  },

  /** Forgets that a product stands in for this line, in every recipe. */
  removeSubstitute: async (
    id: string,
    ingredientId: string,
    templateId: string,
  ): Promise<void> => {
    await api.delete(
      `/recipes/${id}/ingredients/${ingredientId}/substitutes/${templateId}`,
    );
  },

  /** Cooks this line with a named substitute, until it is cooked or undone. */
  chooseSubstitute: async (
    id: string,
    ingredientId: string,
    templateId: string,
  ): Promise<void> => {
    await api.put(`/recipes/${id}/ingredients/${ingredientId}/substitute`, {
      template_id: templateId,
    });
  },

  dropSubstitute: async (id: string, ingredientId: string): Promise<void> => {
    await api.delete(`/recipes/${id}/ingredients/${ingredientId}/substitute`);
  },

  getHistory: async (
    id: string,
    params?: { limit?: number; offset?: number },
  ): Promise<CookingHistoryItem[]> => {
    const response = await api.get<{ items: CookingHistoryItem[] }>(
      `/recipes/${id}/history`,
      { params },
    );
    return response.data.items;
  },

  recordCooking: async (
    recipeId: string,
    options?: { servings?: number; sessionId?: string },
  ): Promise<CookingHistoryItem> => {
    const response = await api.post<CookingHistoryItem>(
      `/recipes/${recipeId}/history`,
      {
        ...(options?.servings ? { servings: options.servings } : {}),
        // The cook that follows a picking run is the same dinner: naming the
        // session closes that entry instead of opening a second one.
        ...(options?.sessionId ? { session_id: options.sessionId } : {}),
      },
    );
    return response.data;
  },

  patchHistory: async (
    recipeId: string,
    sessionId: string,
    data: { notes?: string | null; rating?: number | null },
  ): Promise<CookingHistoryItem> => {
    const response = await api.patch<CookingHistoryItem>(
      `/recipes/${recipeId}/history/${sessionId}`,
      data,
    );
    return response.data;
  },

  uploadImage: async (
    id: string,
    file: File,
  ): Promise<{ image_url: string }> => {
    const image = await prepareImageUpload(file);
    assertFileSize(image, IMAGE_UPLOAD_MAX_BYTES);
    const form = new FormData();
    form.append("image", image);
    const response = await api.post<{ image_url: string }>(
      `/recipes/${id}/image`,
      form,
    );
    return response.data;
  },

  deleteImage: async (id: string): Promise<void> => {
    await api.delete(`/recipes/${id}/image`);
  },

  getCost: async (id: string, servings?: number): Promise<RecipeCost> => {
    const response = await api.get<RecipeCost>(`/recipes/${id}/cost`, {
      params: servings ? { servings } : undefined,
    });
    return response.data;
  },

  getTags: async (params?: {
    search?: string;
    tags?: string;
    is_favorite?: boolean;
    collection_id?: string;
  }): Promise<RecipeTagItem[]> => {
    return getEveryPage<RecipeTagItem>("/recipes/tags", params);
  },

  setTagColor: async (
    name: string,
    color: string | null,
  ): Promise<{ name: string; color: string | null }> => {
    const response = await api.patch<{ name: string; color: string | null }>(
      `/recipes/tags/${encodeURIComponent(name)}/color`,
      { color },
    );
    return response.data;
  },

  deleteTag: async (
    name: string,
  ): Promise<{ name: string; updated_recipes: number }> => {
    const response = await api.delete<{
      name: string;
      updated_recipes: number;
    }>(`/recipes/tags/${encodeURIComponent(name)}`);
    return response.data;
  },

  mergeTags: async (req: TagMergeRequest): Promise<TagMergeResponse> => {
    const response = await api.post<TagMergeResponse>(
      "/recipes/tags/merge",
      req,
    );
    return response.data;
  },

  exportRecipe: async (
    id: string,
    format: "json" | "schema_org" = "json",
  ): Promise<Record<string, unknown>> => {
    const response = await api.get<Record<string, unknown>>(
      `/recipes/${id}/export`,
      { params: { format } },
    );
    return response.data;
  },

  previewImport: async (
    req: RecipeImportRequest,
  ): Promise<RecipeImportPreview> => {
    const response = await api.post<RecipeImportPreview>(
      "/recipes/import/preview",
      req,
      { timeout: LONG_REQUEST_TIMEOUT_MS },
    );
    return response.data;
  },
};
