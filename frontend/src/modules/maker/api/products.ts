import { api } from "@/lib/api/client";
import { clampProductSearch } from "@/module-sdk";

/**
 * A product the maker module can point at, as an output or an ingredient. Same
 * shape as the documents picker returns.
 *
 * Read and written through core: maker requires only `items` and `locations`,
 * and `/warehouse/product-search` answers 403 where the warehouse module is
 * off.
 */
export interface ProductOption {
  product_template_id: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  brand: string | null;
  uom_id: string | null;
  uom_symbol: string | null;
  /** The units the product states one stock unit's weight or volume in; a line
   * may use any unit of their kind. */
  measure_uom_ids?: string[];
  /** What one stock unit weighs, where the product states it. */
  unit_weight?: { value: number; uom_id: string };
  image_url: string | null;
  is_stub: boolean;
}

interface ProductTemplateResponse {
  id: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  brand: string | null;
  uom_id: string | null;
  weight_value?: number | null;
  weight_uom_id?: string | null;
  volume_value?: number | null;
  volume_uom_id?: string | null;
  image_url: string | null;
  meta_data?: Record<string, unknown> | null;
}

function toOption(template: ProductTemplateResponse): ProductOption {
  return {
    product_template_id: template.id,
    name: template.name,
    sku: template.sku,
    barcode: template.barcode,
    brand: template.brand,
    uom_id: template.uom_id,
    // Core returns the UoM id only; callers resolve the symbol from their UoM
    // list.
    uom_symbol: null,
    measure_uom_ids: [
      template.weight_value ? template.weight_uom_id : null,
      template.volume_value ? template.volume_uom_id : null,
    ].filter((id): id is string => !!id),
    unit_weight:
      template.weight_value && template.weight_uom_id
        ? {
            value: Number(template.weight_value),
            uom_id: template.weight_uom_id,
          }
        : undefined,
    image_url: template.image_url,
    is_stub: template.meta_data?.is_stub === true,
  };
}

export const makerProductsApi = {
  /** Fuzzy name search over the org's product templates (min. 2 chars). */
  search: async (query: string, limit = 10): Promise<ProductOption[]> => {
    const response = await api.get<ProductTemplateResponse[]>(
      "/items/product-templates",
      { params: { search: clampProductSearch(query), limit } },
    );
    return response.data.map(toOption);
  },

  get: async (templateId: string): Promise<ProductOption> => {
    const response = await api.get<ProductTemplateResponse>(
      `/items/product-templates/${templateId}`,
    );
    return toOption(response.data);
  },

  /**
   * Create a product from the formula sheet. The unit is required: without it
   * yield, planned quantity and cost per unit would be bare digits.
   */
  create: async (name: string, uomId: string): Promise<ProductOption> => {
    const response = await api.post<ProductTemplateResponse>(
      "/items/product-templates",
      { name, uom_id: uomId },
    );
    return toOption(response.data);
  },
};
