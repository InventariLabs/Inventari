/**
 * The ingredients of a recipe not saved yet: what a line may not add, and what
 * the batch weighs going in.
 */

import type { TFunction } from "i18next";
import { unitLabel } from "@/lib/i18nHelpers";
import type { ProductOption } from "@/modules/maker/api/products";
import type { Uom } from "@/types";

export interface DraftIngredient {
  /** Tells this row from the others. */
  key: string;
  product: ProductOption;
  /** With a point for its decimals. */
  qty: string;
  uomId: string;
}

/** A name nobody has yet: the product is created when the recipe is saved. */
const STAGED = "new:";

export function stagedProduct(
  id: string,
  name: string,
  uomId: string,
): ProductOption {
  return {
    product_template_id: `${STAGED}${id}`,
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

export function isStaged(product: ProductOption): boolean {
  return product.product_template_id.startsWith(STAGED);
}

/** The same words, whatever their case and spacing; diacritics tell apart. */
export function sameName(a: string, b: string): boolean {
  const key = (name: string) =>
    name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  return key(a) === key(b);
}

/** Two lines that would be one product once the recipe is saved. */
function sameProduct(a: ProductOption, b: ProductOption): boolean {
  if (a.product_template_id === b.product_template_id) return true;
  return (isStaged(a) || isStaged(b)) && sameName(a.name, b.name);
}

/**
 * Whether a line in this unit can be read as the product's stock unit: the same
 * kind of unit, or the kind of the weight or volume the product states for one.
 */
function convertible(
  product: ProductOption,
  uomId: string,
  uoms: Uom[],
): boolean {
  const category = (id: string) => uoms.find((u) => u.id === id)?.category_id;
  const wanted = category(uomId);
  const own = [product.uom_id, ...(product.measure_uom_ids ?? [])]
    .flatMap((id) => (id ? [category(id)] : []))
    .filter(Boolean);
  return !wanted || own.length === 0 || own.includes(wanted);
}

export interface LineContext {
  t: TFunction<"maker">;
  uoms: Uom[];
  /** The other lines of the recipe. */
  others: DraftIngredient[];
  /** The product the recipe makes, once it is picked. */
  output: ProductOption | null;
}

/** Why this line cannot go into the recipe, or nothing when it can. */
export function lineRefusal(
  { t, uoms, others, output }: LineContext,
  product: ProductOption,
  uomId: string,
): string | undefined {
  if (output && sameProduct(output, product)) {
    return t("newRecipe.errors.ownProduct", {
      ns: "maker",
      name: product.name,
    });
  }
  if (others.some((row) => sameProduct(row.product, product))) {
    return t("composition.errors.duplicateIngredient", { ns: "maker" });
  }
  if (!convertible(product, uomId, uoms)) {
    const symbol = (id: string | null) =>
      unitLabel(t, uoms.find((u) => u.id === id)?.symbol);
    return t("newRecipe.errors.unconvertible", {
      ns: "maker",
      name: product.name,
      stock: symbol(product.uom_id),
      unit: symbol(uomId),
    });
  }
  return undefined;
}

export interface BatchGrams {
  /** Null when no line can be weighed. */
  grams: number | null;
  /** The lines nothing weighs, which the sum leaves out. */
  unweighed: string[];
}

/**
 * What the lines weigh together, as the server reads them: a weight as it is
 * written, anything else through what one unit of its product weighs.
 */
export function batchGrams(rows: DraftIngredient[], uoms: Uom[]): BatchGrams {
  const byId = new Map(uoms.map((uom) => [uom.id, uom]));
  const gram = uoms.find((uom) => uom.symbol === "g");
  const convert = (qty: number, from?: Uom, to?: Uom) =>
    from && to && from.category_id === to.category_id
      ? (qty * Number(from.factor)) / Number(to.factor)
      : null;
  let grams = 0;
  const unweighed: string[] = [];
  for (const { product, qty, uomId } of rows) {
    const uom = byId.get(uomId);
    let weight = convert(Number(qty), uom, gram);
    if (weight === null && product.unit_weight) {
      const count = convert(Number(qty), uom, byId.get(product.uom_id ?? ""));
      const each = convert(
        product.unit_weight.value,
        byId.get(product.unit_weight.uom_id),
        gram,
      );
      weight = count !== null && each !== null ? count * each : null;
    }
    if (weight === null) unweighed.push(product.name);
    else grams += weight;
  }
  return {
    grams: unweighed.length < rows.length ? grams : null,
    unweighed,
  };
}
