import type { RecipeIngredient } from "@/modules/recipes/types/core";
import { formatQuantityLocale, toAmount } from "@/utils/formatters";

export const COUNTABLE_UOMS = new Set([
  "pcs",
  "szt",
  "szt.",
  "pc",
  "piece",
  "pieces",
  "sztuk",
  "jajko",
  "jajka",
]);

/** Decimal → vulgar fraction, matched within ±0.02. */
const FRACTIONS: [number, string][] = [
  [0.125, "⅛"],
  [0.25, "¼"],
  [1 / 3, "⅓"],
  [0.375, "⅜"],
  [0.5, "½"],
  [0.625, "⅝"],
  [2 / 3, "⅔"],
  [0.75, "¾"],
  [0.875, "⅞"],
];

const FRAC_TOLERANCE = 0.02;

/**
 * Format a quantity in recipe-friendly style:
 * - whole numbers: "3"
 * - recognized fractions: "½", "1½", "2⅓"
 * - otherwise: up to 1 decimal ("1.2"), or up to 2 for amounts under one
 *   ("0.15")
 */
export const fmtQty = (qty: number): string => {
  if (qty <= 0) return "0";

  const whole = Math.floor(qty);
  const frac = qty - whole;

  if (frac < FRAC_TOLERANCE) return String(whole);

  for (const [val, symbol] of FRACTIONS) {
    if (Math.abs(frac - val) < FRAC_TOLERANCE) {
      return whole > 0 ? `${whole}${symbol}` : symbol;
    }
  }

  // Close to next whole number (e.g. 2.98 → 3)
  if (1 - frac < FRAC_TOLERANCE) return String(whole + 1);

  // Otherwise one decimal, two under one, with the reader's decimal mark.
  return formatQuantityLocale(String(qty), qty < 1 ? 2 : 1);
};

export const isFractionalCountable = (
  qty: number,
  uom: string | null,
): boolean => {
  const unit = (uom ?? "").toLowerCase();
  return (
    COUNTABLE_UOMS.has(unit) &&
    !Number.isInteger(parseFloat(Number(qty).toFixed(3)))
  );
};

/**
 * Weight and volume units whose small amounts read as seasoning, for the recipe
 * card's collapsed section and the import review's "Spice" chip.
 */
const SPICE_UOMS = new Set(["g", "ml", "mg"]);
const SPICE_THRESHOLD = 10;

/**
 * Whether an amount is small enough to fold away as seasoning. Pieces never
 * are: one egg or half a carton of milk stays under its own heading. A piece
 * the cook means as a spice is marked as one in the import review, and the card
 * folds a row in for the mark as well as for the amount.
 */
export const isSpiceQuantity = (
  quantity: number,
  uomSymbol: string | null,
): boolean => {
  if (uomSymbol == null) return false;
  return SPICE_UOMS.has(uomSymbol.toLowerCase()) && quantity <= SPICE_THRESHOLD;
};

/**
 * Serving counts in [1..max], other than `currentServings`, at which all
 * countable ingredients yield whole numbers.
 */
export function findCleanServings(
  baseServings: number,
  ingredients: RecipeIngredient[],
  currentServings: number,
  maxS = 12,
): number[] {
  const countable = ingredients.filter(
    (i) =>
      COUNTABLE_UOMS.has((i.uom_symbol ?? "").toLowerCase()) &&
      (toAmount(i.quantity) ?? 0) > 0,
  );
  if (countable.length === 0) return [];

  const upper = Math.max(maxS, currentServings + 4);
  const result: number[] = [];
  for (let s = 1; s <= upper; s++) {
    if (s === currentServings) continue;
    const allWhole = countable.every((ing) => {
      const qty = ((toAmount(ing.quantity) ?? 0) * s) / baseServings;
      return Math.abs(qty - Math.round(qty)) < 0.001;
    });
    if (allWhole) result.push(s);
  }
  return result;
}

/**
 * Whether the picking row has no way of reaching stock: the ingredient points
 * at no product and its name matched nothing. Linking is the answer only here;
 * one that is linked but sold out is "missing", which the row's badge already
 * says.
 */
export const needsProductLink = (item: {
  is_linked: boolean;
  recommended_item_id: string | null;
}): boolean => item.is_linked === false && item.recommended_item_id == null;

/**
 * A pick that took only part of what the recipe asks. The status stays "picked"
 * because stock did leave the shelf, so completeness is read from the amounts,
 * as the server does. The rest can still come off another record.
 */
export const isPickingItemPartial = (item: {
  status: string;
  quantity_to_pick: number;
  quantity_picked?: number | null;
}): boolean => {
  const picked = item.quantity_picked ?? 0;
  return (
    item.status === "picked" &&
    picked > 0 &&
    picked + 1e-6 < item.quantity_to_pick
  );
};

/** The class of a group heading among ingredient lines: content, so it keeps
 * the case it was written in. */
export const SECTION_HEADING_CLASS = "text-sm font-semibold text-on";

/** Ingredient lines under their group headings: the ungrouped ones first, then
 * the groups in the order their first line comes. */
export function groupBySection<T extends { section_name?: string | null }>(
  items: T[],
): { name: string | null; items: T[] }[] {
  const sections = new Map<string | null, T[]>([[null, []]]);
  for (const item of items) {
    const name = item.section_name || null;
    const rows = sections.get(name);
    if (rows) rows.push(item);
    else sections.set(name, [item]);
  }
  return [...sections]
    .filter(([, rows]) => rows.length > 0)
    .map(([name, rows]) => ({ name, items: rows }));
}
