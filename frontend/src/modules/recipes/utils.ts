import type { i18n as I18n } from "i18next";
import type {
  IngredientAvailability,
  PickingItem,
  RecipeIngredient,
} from "@/modules/recipes/types/core";
import { unitLabel } from "@/lib/i18nHelpers";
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

  // Under one there is no whole to round to: 0.01 kg is not 0 kg.
  if (whole > 0 && frac < FRAC_TOLERANCE) return String(whole);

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

/**
 * The number that picks a unit's plural beside `fmtQty`: the one printed, so
 * 4.98 cups, shown as 5, takes the form of five.
 *
 * A part of one unit reads as one unit ("½ cup") except where the language has
 * a form for fractions; those are the ones that also tell "few" apart
 * ("½ szklanki").
 */
function pluralCount(qty: number, language: string): number {
  const nearest = Math.round(qty);
  const printsWhole =
    nearest > 0 && Math.abs(qty - nearest) < (qty < 1 ? FRAC_TOLERANCE : 0.05);
  if (printsWhole) return nearest;
  const { pluralCategories } = new Intl.PluralRules(language).resolvedOptions();
  return qty < 1 && !pluralCategories.includes("few") ? 1 : qty;
}

/** "¾ łyżeczki": an amount as a recipe writes it, in the reader's words. */
export function recipeAmount(
  { t, language }: Pick<I18n, "t" | "language">,
  qty: number,
  symbol: string | null | undefined,
): string {
  if (qty <= 0) return "";
  const unit = unitLabel(t, symbol, pluralCount(qty, language));
  return `${fmtQty(qty)} ${unit}`.trim();
}

/**
 * What the recipe asks of an ingredient, scaled to the servings: the source's
 * own amount where one is kept and its unit has a name, otherwise the line's,
 * before its unit's step rounds it up.
 */
export function ingredientAmount(
  i18n: Pick<I18n, "t" | "language" | "exists">,
  ingredient: IngredientAvailability,
): string {
  const { original_quantity, original_unit_symbol } = ingredient;
  if (
    original_quantity &&
    original_unit_symbol &&
    i18n.exists(`common:units.${original_unit_symbol}`)
  ) {
    return recipeAmount(i18n, original_quantity, original_unit_symbol);
  }
  return recipeAmount(
    i18n,
    ingredient.required_quantity_unrounded ?? ingredient.required_quantity,
    ingredient.required_uom,
  );
}

/** How an ingredient stands: at home, for the reader to look at, or lacking. */
export type IngredientStanding = "have" | "check" | "short" | "missing";

/** "Always at home" goes first: nobody has to look at such a line or buy it. */
export function ingredientStanding({
  status,
  excluded,
}: Pick<IngredientAvailability, "status" | "excluded">): IngredientStanding {
  if (excluded || status === "available" || status === "available_approx") {
    return "have";
  }
  if (status === "insufficient") return "short";
  return status === "missing" ? "missing" : "check";
}

/** A lacking line that something at home was named as standing in for. */
export function offersSubstitute({
  substitute,
  substitutes,
  excluded,
}: Pick<
  IngredientAvailability,
  "substitute" | "substitutes" | "excluded"
>): boolean {
  return (
    !substitute && !excluded && !!substitutes?.some((other) => other.at_home)
  );
}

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

/** What a picking line is called: the product taken, a substitute's included. */
export const takenName = (
  item: Pick<PickingItem, "name" | "substitute_name">,
): string => item.substitute_name ?? item.name;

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
