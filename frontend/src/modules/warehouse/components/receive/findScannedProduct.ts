import { documentsProductsApi } from "@/modules/warehouse/api/documents_products";
import type { ProductSearchResult } from "@/modules/warehouse/api/documents";
import type { ScannedLot } from "./receiveDraft";

/** A plain barcode is 8–14 digits (`backend/app/core/barcode.py`); anything
 *  else in the field is a name a person typed, or a code that wraps one. */
export const PLAIN_BARCODE = /^\d{8,14}$/;

/** What a code read off the goods leads to. */
export interface ScannedProduct {
  /** What the product is looked up and saved by: the GTIN of a supplier's
   *  GS1 code, else the code as read. */
  code: string;
  product: ProductSearchResult | null;
  /** The lot and date a GS1 code carried. */
  lot?: ScannedLot;
}

export async function findScannedProduct(
  code: string,
): Promise<ScannedProduct> {
  const search = async (query: string) =>
    (await documentsProductsApi.productSearch(query, 5))[0] ?? null;
  const direct = await search(code);
  if (direct || PLAIN_BARCODE.test(code)) return { code, product: direct };
  const goods = await documentsProductsApi.readGs1(code);
  if (!goods) return { code, product: null };
  const batchNumber = goods.batch_number ?? "";
  const expiryDate = goods.expiry_date ?? "";
  return {
    code: goods.product_code,
    product: await search(goods.product_code),
    lot: batchNumber || expiryDate ? { batchNumber, expiryDate } : undefined,
  };
}
