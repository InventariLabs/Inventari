import {
  productTemplatesApi,
  type ProductTemplate,
} from "@/lib/api/productTemplates";
import type { ProductComboboxOption } from "@/components/ui/ProductCombobox";

/** Product search in the shape `ProductCombobox` asks for. */
export async function searchProductTemplates(
  query: string,
): Promise<ProductComboboxOption[]> {
  const templates = await productTemplatesApi.search(query);
  return templates.map(toOption);
}

/**
 * A product made on the spot from a typed name, in the combobox's shape. A
 * scanned code becomes the product's barcode, or the next scan finds nothing.
 */
export async function createProductTemplate(
  name: string,
  uomId: string,
  codes?: { brand?: string; barcode?: string },
): Promise<ProductComboboxOption> {
  return toOption(await productTemplatesApi.create(name, uomId, codes));
}

function toOption(template: ProductTemplate): ProductComboboxOption {
  return {
    product_template_id: template.id,
    name: template.name,
    sku: template.sku,
    barcode: template.barcode,
    image_url: template.image_url,
  };
}
