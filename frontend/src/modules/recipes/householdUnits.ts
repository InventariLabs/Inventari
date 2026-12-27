/**
 * The conversion table as a recipe line reads it. What a tablespoon or a pinch
 * amounts to depends on the ingredient, so the table states it per ingredient;
 * a line offers those units and shows what they come to: "2 łyżki" next to "≈
 * 20 g".
 *
 * Names fold the way the backend's do (diacritics and case away, punctuation to
 * a space), so a row typed as "Mąka (pszenna)" answers a line reading "mąka
 * pszenna".
 */

import type { UnitConversion } from "@/modules/recipes/types/nutrition-defaults";
import type { Uom } from "@/types";

const TRANSLITERATION: Record<string, string> = {
  ł: "l",
  ø: "o",
  đ: "d",
  ð: "d",
  þ: "th",
  ß: "ss",
  æ: "ae",
  œ: "oe",
};

/** An ingredient name as the comparison reads it: ASCII, lower case, spaced. */
export function normalizeIngredientName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[łøđðþßæœ]/g, (char) => TRANSLITERATION[char] ?? char)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Whether a row names this line's ingredient. Either name may carry a qualifier
 * the other leaves out ("Mąka (pszenna)" against "mąka pszenna typ 550"), so
 * one being a prefix of the other counts, at a word boundary: "salt" answers
 * "salt and pepper" but not "saltwater".
 */
export function namesTheIngredient(
  rowName: string,
  ingredientName: string,
): boolean {
  const row = normalizeIngredientName(rowName);
  const line = normalizeIngredientName(ingredientName);
  if (!row || !line) return false;
  if (row === line) return true;
  return (
    line.startsWith(`${row} `) ||
    row.startsWith(`${line} `) ||
    line.includes(` ${row} `) ||
    row.includes(` ${line} `)
  );
}

/** The unit a row's source spelling names, as the catalogue knows it. */
function uomForRow(row: UnitConversion, uoms: Uom[]): Uom | undefined {
  return uoms.find((uom) => uom.symbol === row.source_unit_symbol);
}

/**
 * The catalogue unit a row states its amount in: grams for a tablespoon of
 * flour.
 */
export function metricUomIdForRow(
  row: UnitConversion | null | undefined,
  uoms: Uom[],
): string | undefined {
  if (!row) return undefined;
  return uoms.find((uom) => uom.symbol === row.metric_unit)?.id;
}

/** The row the table holds for this ingredient in the selected unit. */
export function conversionForLine(
  rows: UnitConversion[],
  ingredientName: string,
  unitSymbol: string | null | undefined,
): UnitConversion | null {
  if (!unitSymbol) return null;
  return (
    rows.find(
      (row) =>
        row.source_unit_symbol === unitSymbol &&
        namesTheIngredient(row.ingredient_name, ingredientName),
    ) ?? null
  );
}

/**
 * The household units a line's picker offers, as catalogue ids: the ones the
 * table holds for this ingredient when it names one, otherwise all the table's
 * household units. A row whose measure the catalogue has no unit for offers
 * nothing.
 */
export function householdUomIds(
  rows: UnitConversion[],
  ingredientName: string,
  uoms: Uom[],
): string[] {
  const matching = rows.filter((row) =>
    namesTheIngredient(row.ingredient_name, ingredientName),
  );
  const offered = matching.length ? matching : rows;
  return [
    ...new Set(
      offered
        .map((row) => uomForRow(row, uoms)?.id)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
}

export interface ConvertedAmount {
  amount: number;
  symbol: string;
}

/**
 * The line's amount in the ingredient's own unit, or null when it has none. The
 * row states its unit in a metric one; when the ingredient is kept in another
 * unit of the same measure (a kilogram card), the amount goes through the
 * catalogue's factors.
 */
export function convertedAmount(
  quantity: string | number,
  row: UnitConversion,
  uoms: Uom[],
  ownSymbol?: string | null,
): ConvertedAmount | null {
  const count = Number(quantity);
  if (!Number.isFinite(count) || count <= 0) return null;
  const from = uoms.find((uom) => uom.symbol === row.metric_unit);
  const to = ownSymbol
    ? uoms.find((uom) => uom.symbol === ownSymbol)
    : undefined;
  let amount = count * Number(row.metric_quantity);
  let symbol = row.metric_unit;
  if (
    from &&
    to &&
    from.id !== to.id &&
    from.category_id === to.category_id &&
    Number(from.factor) > 0 &&
    Number(to.factor) > 0
  ) {
    amount = (amount * Number(from.factor)) / Number(to.factor);
    symbol = to.symbol;
  }
  return { amount, symbol };
}
