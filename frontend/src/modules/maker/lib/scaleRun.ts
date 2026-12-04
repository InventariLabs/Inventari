import { formatDecimalQty } from "@/utils/formatters";
import type { EstimateIngredient } from "@/modules/maker/types/maker";

/** A product picked to fill a line that stands for a class. */
export interface StandIn {
  id: string;
  name: string;
}

/** What the person changed on one line of a run from its ingredients. */
export interface Typed {
  qty?: string;
  uomId?: string;
  product?: StandIn | null;
}

/**
 * Where a line starts when the person has not typed it: a quantity in the
 * line's own unit and, for a class, the product that filled it. Without one,
 * a line starts at one batch of the recipe; "make again like this" starts it
 * at what an earlier batch put in.
 */
export type Reference = Record<string, { qty: number; product?: StandIn }>;

/** How many of the line's own unit one of *uomId* is; null when unknown. */
export function factorOf(
  line: EstimateIngredient,
  uomId: string | null | undefined,
): number | null {
  if (!uomId || uomId === line.uom_id) return 1;
  const option = (line.unit_options ?? []).find((each) => each.id === uomId);
  return option?.factor == null ? null : Number(option.factor);
}

/** A quantity typed in *uomId* as the line's own unit; null when unreadable. */
function inLineUnit(
  line: EstimateIngredient,
  qty: string,
  uomId: string | null | undefined,
): number | null {
  const text = qty.trim();
  const factor = factorOf(line, uomId);
  if (text === "" || factor === null) return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? value * factor : null;
}

function startOf(line: EstimateIngredient, reference: Reference): number {
  return reference[line.template_id]?.qty ?? Number(line.batch_qty);
}

function grams(line: EstimateIngredient, qty: number): number | null {
  return line.grams_per_unit == null ? null : qty * Number(line.grams_per_unit);
}

/**
 * The lines the rest of a run is counted from: the recipe's classes together
 * — the meat — or, in a recipe without classes, its heaviest ingredient (the
 * first one when nothing says what the lines weigh).
 */
export function baseLines(
  lines: EstimateIngredient[],
  reference: Reference = {},
): EstimateIngredient[] {
  const classes = lines.filter((line) => line.group_name);
  if (classes.length > 0) return classes;
  if (lines.length === 0) return [];
  let heaviest = lines[0];
  let most = grams(heaviest, startOf(heaviest, reference)) ?? -1;
  for (const line of lines.slice(1)) {
    const weight = grams(line, startOf(line, reference)) ?? -1;
    if (weight > most) {
      heaviest = line;
      most = weight;
    }
  }
  return [heaviest];
}

/**
 * How many times its start every line not typed by hand is taken: what the
 * person typed of the base lines over what those lines start at — by weight
 * when every base line has one, else in their own units. One while no base
 * line was typed.
 */
export function scaleFactor(
  lines: EstimateIngredient[],
  typed: Record<string, Typed>,
  reference: Reference = {},
): number {
  const base = baseLines(lines, reference).filter(
    (line) => typed[line.template_id]?.qty !== undefined,
  );
  if (base.length === 0) return 1;
  const byWeight = base.every((line) => line.grams_per_unit != null);
  let given = 0;
  let start = 0;
  for (const line of base) {
    const entry = typed[line.template_id];
    const typedQty = inLineUnit(
      line,
      entry?.qty ?? "",
      entry?.uomId ?? line.uom_id,
    );
    if (typedQty === null) return 1;
    const from = startOf(line, reference);
    given += byWeight ? (grams(line, typedQty) ?? 0) : typedQty;
    start += byWeight ? (grams(line, from) ?? 0) : from;
  }
  return start > 0 ? given / start : 1;
}

/**
 * *value* on the line's step, rounded up: a run takes salt kept in
 * kilograms in whole grams and casings in whole pieces, and a hair more of
 * either is closer to the recipe than a hair less.
 */
export function onStep(value: number, step: string | null | undefined): number {
  const size = Number(step);
  if (!Number.isFinite(size) || size <= 0) return Number(value.toFixed(6));
  const decimals = (String(step).split(".")[1] ?? "").replace(/0+$/, "").length;
  return Number((Math.ceil(value / size - 1e-9) * size).toFixed(decimals));
}

/**
 * What a line not typed by hand reads: its start times *factor*, on its step,
 * written in *uomId*. Empty when that unit says nothing of the line's.
 */
export function scaledQty(
  line: EstimateIngredient,
  factor: number,
  uomId: string | null,
  reference: Reference = {},
): string {
  const inLine = onStep(startOf(line, reference) * factor, line.qty_step);
  const unit = factorOf(line, uomId);
  if (unit === null || unit <= 0) return "";
  return formatDecimalQty(String(Number((inLine / unit).toFixed(6))));
}
