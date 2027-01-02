import type { components } from "@/types/api-generated";
import type { ProductOption } from "@/modules/maker/api/products";

const STAGED = "pending:";

/**
 * A product typed into the search of a sheet that may be abandoned: picked like
 * any other, but saved only by the request that saves the rest of the sheet.
 */
export async function stageProduct(
  name: string,
  uomId: string,
): Promise<ProductOption> {
  return {
    product_template_id: `${STAGED}${uomId}`,
    name,
    sku: null,
    barcode: null,
    brand: null,
    uom_id: uomId,
    uom_symbol: null,
    image_url: null,
    is_stub: false,
  };
}

/** What to create for a staged product, or null for one already saved. */
export function newProductOf(
  product: Pick<ProductOption, "product_template_id" | "name" | "uom_id">,
): components["schemas"]["BridgeNewProduct"] | null {
  return product.uom_id && product.product_template_id.startsWith(STAGED)
    ? { name: product.name, uom_id: product.uom_id }
    : null;
}
