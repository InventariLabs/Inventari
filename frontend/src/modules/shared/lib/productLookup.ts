import type { components } from "@/types/api-generated";
import { api } from "@/lib/api/client";

/**
 * Finding a product by the barcode on its packaging, or by the name being typed
 * into a form. Shared by the receipt form, order lines and the document line
 * list.
 *
 * The name lookup uses the same matching as the item create path, so the unit a
 * form shows is the one the saved record gets.
 */
export type ProductTemplateLookupResult =
  components["schemas"]["ProductTemplateLookupResult"];

/** What the lookup may be asked with. At least one of the two is required. */
export interface ProductLookupQuery {
  barcode?: string;
  name?: string;
  brand?: string;
}

/**
 * A product template by barcode and/or name. The endpoint answers `null`, not a
 * 404, when nothing matches.
 */
export async function lookupProduct(
  query: ProductLookupQuery,
): Promise<ProductTemplateLookupResult | null> {
  const response = await api.get<ProductTemplateLookupResult | null>(
    "/items/product-templates/lookup",
    { params: query },
  );
  return response.data ?? null;
}

export async function lookupProductByBarcode(
  barcode: string,
): Promise<ProductTemplateLookupResult | null> {
  return lookupProduct({ barcode });
}
