import { ratioBetween } from "@/modules/maker/lib/readableQty";
import { parseUsed } from "@/modules/maker/lib/usedIngredients";
import { decimalForInput } from "@/utils/formatters";
import type { EstimateIngredient } from "@/modules/maker/types/maker";

/** A quantity typed by hand, kept in the unit it was typed in. */
export interface TypedQty {
  text: string;
  unit: string | null;
  /** Unit symbol → its size, for units that are not a thousand times apart. */
  sizes?: Record<string, number>;
}

/** A line of a run sized by its ingredients, as typed: a number and its unit. */
export interface TypedLine {
  qty: string;
  uomId: string;
}

/**
 * What was typed, written in *unit*: 0.95 l reads 950 ml in a field that counts
 * in millilitres. Text that is no quantity stays as it is; null when the two
 * units do not convert.
 */
export function textInUnit(
  typed: TypedQty,
  unit: string | null,
): string | null {
  const qty = parseUsed(typed.text);
  if (typed.unit === unit || qty === null) return typed.text;
  const from = typed.sizes?.[typed.unit ?? ""];
  const to = typed.sizes?.[unit ?? ""];
  const ratio = from && to ? from / to : ratioBetween(typed.unit, unit);
  return ratio === null ? null : decimalForInput((qty * ratio).toFixed(9));
}

/** The units a recipe's line may be written in, by symbol, with their sizes. */
function unitsOf(line: EstimateIngredient) {
  const own = { id: line.uom_id, symbol: line.uom_symbol, factor: "1" };
  return [own, ...(line.unit_options ?? [])].flatMap(
    ({ id, symbol, factor }) =>
      id && symbol && factor != null
        ? [{ id, symbol, factor: Number(factor) }]
        : [],
  );
}

/** What was typed of a line, for a run sized by what goes in. */
export function asLine(
  line: EstimateIngredient,
  typed: TypedQty,
): TypedLine | null {
  const units = unitsOf(line);
  const unit = units.find((each) => each.symbol === typed.unit) ?? units[0];
  const text = unit && textInUnit(typed, unit.symbol);
  if (text == null) return null;
  const qty = parseUsed(text);
  return { qty: qty === null ? "" : String(qty), uomId: unit.id };
}

/** What was typed of a line, for a run sized by how much it makes. */
export function asUsed(
  line: EstimateIngredient,
  typed: { qty: string; uomId: string | null },
): TypedQty {
  const units = unitsOf(line);
  const unit = units.find((each) => each.id === typed.uomId);
  return {
    text: decimalForInput(typed.qty),
    unit: unit?.symbol ?? line.uom_symbol ?? null,
    sizes: Object.fromEntries(units.map((each) => [each.symbol, each.factor])),
  };
}
