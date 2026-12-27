import { api } from "./client";
import type { components } from "@/types/api-generated";
import { SEARCH_MAX_LENGTH } from "@/lib/productSearch";

export interface ProductTemplateNutritionInfo {
  calories_kcal?: number | null;
  protein_g?: number | null;
  fat_g?: number | null;
  saturated_fat_g?: number | null;
  carbs_g?: number | null;
  fiber_g?: number | null;
  sugar_g?: number | null;
  salt_g?: number | null;
}

export type ProductTemplate = components["schemas"]["ProductTemplate"];

/** A name longer than the endpoint's limit is searched by its opening, because
 *  all of it would be refused. Cut by code points, the unit the endpoint counts
 *  in: a cut inside an emoji leaves a lone surrogate, which
 *  `encodeURIComponent` throws on. */
export function clampProductSearch(query: string): string {
  return Array.from(query).slice(0, SEARCH_MAX_LENGTH).join("");
}

export const productTemplatesApi = {
  get: async (templateId: string): Promise<ProductTemplate> => {
    const { data } = await api.get(`/items/product-templates/${templateId}`);
    return data;
  },

  search: async (query: string, limit = 10): Promise<ProductTemplate[]> => {
    const { data } = await api.get(`/items/product-templates`, {
      params: { search: clampProductSearch(query), limit },
    });
    return data;
  },

  /** Create a product from a name and a unit. A scanned code goes with it, or
   *  the next scan would not find the product. */
  create: async (
    name: string,
    uomId: string,
    codes?: { brand?: string; barcode?: string },
  ): Promise<ProductTemplate> => {
    const { data } = await api.post(`/items/product-templates`, {
      name,
      uom_id: uomId,
      brand: codes?.brand || undefined,
      barcode: codes?.barcode || undefined,
    });
    return data;
  },

  /** Change a product that has no records yet; only the fields given are
   *  written, and a weight or volume given as null is cleared. */
  update: async (
    templateId: string,
    changes: components["schemas"]["ProductTemplateDefinitionUpdate"],
  ): Promise<ProductTemplate> => {
    const { data } = await api.patch<ProductTemplate>(
      `/items/product-templates/${templateId}`,
      changes,
    );
    return data;
  },

  /** Move everything *mergedId* has to *keptId* and delete it. Cannot be undone. */
  merge: async (keptId: string, mergedId: string): Promise<ProductTemplate> => {
    const { data } = await api.post<ProductTemplate>(
      `/items/product-templates/${keptId}/merge`,
      {
        merged_template_id: mergedId,
      } satisfies components["schemas"]["ProductTemplateMerge"],
    );
    return data;
  },

  /** A fresh internal EAN-13 for a product without a manufacturer's code.
   *  Nothing is assigned until the form is saved. */
  generateBarcode: async (): Promise<string> => {
    const { data } = await api.post<
      components["schemas"]["GeneratedProductCode"]
    >(`/items/product-templates/generate-barcode`, undefined, {
      readOnly: true,
    });
    return data.barcode;
  },

  /** How many products the organization can pick from. */
  count: async (): Promise<number> => {
    const { data } = await api.get(`/items/product-templates/count`);
    return data.count;
  },

  /** How much of this product the organization holds, summed the way the
   *  low-stock threshold is measured: internal locations only. */
  getStock: async (
    templateId: string,
  ): Promise<components["schemas"]["ProductTemplateStockResponse"]> => {
    const { data } = await api.get(
      `/items/product-templates/${templateId}/stock`,
    );
    return data;
  },

  updateNutrition: async (
    templateId: string,
    nutritionInfo: ProductTemplateNutritionInfo | null,
  ): Promise<void> => {
    await api.patch(`/items/product-templates/${templateId}/nutrition`, {
      nutrition_info: nutritionInfo,
    });
  },
};
