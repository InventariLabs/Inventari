import { foldHyphens } from "@/module-sdk";
import { documentsProductsApi } from "@/modules/warehouse/api/documents_products";
import type { ProductSearchResult } from "@/modules/warehouse/api/documents";
import type { ScannedLot } from "./receiveDraft";

/**
 * A plain barcode is 8–14 digits (`backend/app/core/barcode.py`); anything else
 * in the field is a name a person typed, or a code that wraps one.
 */
export const PLAIN_BARCODE = /^\d{8,14}$/;

/**
 * A GTIN-14 with an indicator digit (`is_carton_gtin` in the same file): a pack
 * of a product or a variable-measure item, never a product's barcode.
 */
export function isCartonGtin(code: string): boolean {
  if (!/^[1-9]\d{13}$/.test(code)) return false;
  const sum = [...code.slice(0, -1)]
    .reverse()
    .reduce((total, digit, at) => total + Number(digit) * (at % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === Number(code.slice(-1));
}

export interface ScannedProduct {
  /** What the product is looked up and saved by: the GTIN of a supplier's
   *  GS1 code, else the code as read. */
  code: string;
  product: ProductSearchResult | null;
  /** The lot and date a GS1 code carried. */
  lot?: ScannedLot;
  /** A carton's code that no product carries: the person picks the product. */
  carton: boolean;
}

export async function findScannedProduct(
  code: string,
): Promise<ScannedProduct> {
  const search = async (query: string) =>
    (await documentsProductsApi.productSearch(query, 5))[0] ?? null;
  const read = (
    saved: string,
    product: ProductSearchResult | null,
    lot?: ScannedLot,
  ) => ({
    code: saved,
    product,
    lot,
    carton: !product && isCartonGtin(saved),
  });
  const barcode = foldHyphens(code);
  // The search takes the text as typed: it answers both forms of an ISBN.
  const direct = await search(code);
  if (direct || PLAIN_BARCODE.test(barcode)) return read(barcode, direct);
  const goods = await documentsProductsApi.readGs1(code);
  if (!goods) return read(code, null);
  const batchNumber = goods.batch_number ?? "";
  const expiryDate = goods.expiry_date ?? "";
  const lot =
    batchNumber || expiryDate || goods.lot_unclear
      ? {
          batchNumber,
          expiryDate,
          unclear: goods.lot_unclear,
          lotKnown: goods.lot_known === true,
        }
      : undefined;
  return read(goods.product_code, await search(goods.product_code), lot);
}
