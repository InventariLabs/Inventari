/**
 * The conversion table as a recipe line reads it.
 *
 * A recipe may be written in the measures a cook uses — a tablespoon of
 * flour, a pinch of salt — and the amount one of those is depends on the
 * ingredient itself. The table says what it is for each ingredient; a line
 * offers those units and shows the amount they come to in the ingredient's
 * own measure, so "2 łyżki" reads next to "≈ 20 g" before it is saved.
 *
 * The matching folds the same way the backend's does — diacritics and case
 * away, punctuation to a space — so a row typed as "Mąka (pszenna)" answers
 * a line reading "mąka pszenna".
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
 * Whether a row names this line's ingredient.
 *
 * A catalogue row carries a qualifier the line often leaves out — "Mąka
 * (pszenna)" against "mąka pszenna typ 550" — so one name being a whole
 * prefix of the other counts, at a word boundary. "Salt" answers "salt and
 * pepper"; "saltwater" does not answer "salt".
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

/** The catalogue unit a row states its amount in — grams for a tablespoon of flour. */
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
 * The household units a line's picker offers.
 *
 * The ones the table holds for this ingredient when it names one — offering
 * every measure under the sun beside the two that fit is a choice nobody
 * makes — and all the table's household units otherwise, which is what a
 * line written before its ingredient had a row still needs. The catalogue's
 * units come back by id; a row naming a measure the catalogue has no unit
 * for offers nothing, because there is nothing to pick.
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
 * The line's amount in the ingredient's own unit, or null when it has none.
 *
 * The row states what one of its units is in a metric unit. When the line's
 * ingredient is kept in another unit of the same measure — grams against a
 * kilogram card — the amount goes through the catalogue's factors, so the
 * hint says what the shelf will be asked for.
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
