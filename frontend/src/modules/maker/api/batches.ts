import { api, getEveryPage } from "@/lib/api/client";
import type {
  BatchRecord,
  IngredientBatchPlanResponse,
  IngredientRunInput,
  OutputBatch,
  ProductionAttachment,
  ProductionPreviewResponse,
  ShelfLife,
} from "@/modules/maker/types/maker";

/**
 * What the ingredient batch plan is asked for: the run as its form names it.
 * A saved draft names itself by `order_id`, so a run from ingredients is
 * planned from what it states; one not saved yet sends those ingredients.
 */
export interface IngredientBatchQuery {
  output_template_id: string;
  planned_qty?: string;
  output_location_id: string;
  recipe_id?: string | null;
  order_id?: string;
  from_ingredients?: IngredientRunInput;
}

/**
 * A run's batches: the output's shelf life, hold and record, the batches its
 * ingredients are taken from, and the files filed under it.
 */
export const batchesApi = {
  ingredientBatches: async (
    query: IngredientBatchQuery,
  ): Promise<IngredientBatchPlanResponse> => {
    const { recipe_id, from_ingredients, ...rest } = query;
    const named = recipe_id ? { ...rest, recipe_id } : rest;
    // A run from ingredients nobody has saved: its list does not fit a query
    // string, and its preview answers the plan.
    if (from_ingredients) {
      const preview = await api.post<ProductionPreviewResponse>(
        "/maker/production/orders/preview",
        { ...named, from_ingredients },
      );
      return { ingredients: preview.data.ingredient_batches ?? [] };
    }
    const response = await api.get<IngredientBatchPlanResponse>(
      "/maker/production/ingredient-batches",
      { params: named },
    );
    return response.data;
  },

  shelfLife: async (templateId: string): Promise<ShelfLife> => {
    const response = await api.get<ShelfLife>(
      `/maker/production/shelf-lives/${templateId}`,
    );
    return response.data;
  },

  setShelfLife: async (
    templateId: string,
    days: number | null,
  ): Promise<ShelfLife> => {
    const response = await api.put<ShelfLife>(
      `/maker/production/shelf-lives/${templateId}`,
      { shelf_life_days: days },
    );
    return response.data;
  },

  hold: async (orderId: string, reason: string): Promise<OutputBatch> => {
    const response = await api.post<OutputBatch>(
      `/maker/production/orders/${orderId}/hold`,
      {
        reason,
      },
    );
    return response.data;
  },

  release: async (orderId: string): Promise<OutputBatch> => {
    const response = await api.post<OutputBatch>(
      `/maker/production/orders/${orderId}/release`,
    );
    return response.data;
  },

  record: async (orderId: string): Promise<BatchRecord> => {
    const response = await api.get<BatchRecord>(
      `/maker/production/orders/${orderId}/record`,
    );
    return response.data;
  },

  attachments: async (orderId: string): Promise<ProductionAttachment[]> =>
    getEveryPage<ProductionAttachment>(
      `/maker/production/orders/${orderId}/attachments`,
    ),

  uploadAttachment: async (
    orderId: string,
    file: File,
  ): Promise<ProductionAttachment> => {
    const form = new FormData();
    form.append("file", file);
    const response = await api.post<ProductionAttachment>(
      `/maker/production/orders/${orderId}/attachments`,
      form,
    );
    return response.data;
  },

  deleteAttachment: async (
    orderId: string,
    attachmentId: string,
  ): Promise<void> => {
    await api.delete(
      `/maker/production/orders/${orderId}/attachments/${attachmentId}`,
    );
  },
};
