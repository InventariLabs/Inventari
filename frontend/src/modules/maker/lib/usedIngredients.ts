import { readableQty } from "@/modules/maker/lib/readableQty";
import { typedDecimal } from "@/utils/formatters";
import type {
  IngredientBatchPlan,
  ProductionOrder,
  UsedIngredient,
} from "@/modules/maker/types/maker";

/**
 * One ingredient a closing run lists: what the run takes of it — the figure
 * the field starts from — in the unit it reads in: its stock unit, or the
 * finer one for a small amount, as the run's list of ingredients does.
 */
export interface UsedRow {
  templateId: string;
  name: string;
  unit: string | null;
  taken: number;
  /** How many of ``unit`` make one stock unit, the one that is sent. */
  perStock: number;
}

/** Ingredient → what the person typed as really used, in the row's unit. */
export type UsedValues = Record<string, string>;

/** An ingredient typed as used in another quantity than the run takes. */
export interface UsedDifference {
  row: UsedRow;
  used: number;
}

/** A row from what the run takes, given in the stock unit. */
function usedRow(
  templateId: string,
  name: string,
  unit: string | null,
  stockTaken: number,
): UsedRow {
  const taken = Number(stockTaken.toFixed(PLACES));
  const shown = readableQty(taken, unit);
  return {
    templateId,
    name,
    unit: shown.symbol,
    taken: shown.finer ? Number(shown.qty) : taken,
    perStock: shown.finer ? Math.round(Number(shown.qty) / taken) : 1,
  };
}

/** The places the server compares a quantity at: the run's lines keep four. */
const PLACES = 4;

function same(a: number, b: number): boolean {
  return a.toFixed(PLACES) === b.toFixed(PLACES);
}

/** The rows of a draft's closing: one per ingredient of its batch plan. */
export function rowsFromPlans(plans: IngredientBatchPlan[]): UsedRow[] {
  return plans.map((plan) =>
    usedRow(
      plan.template_id,
      plan.template_name ?? "—",
      plan.uom_symbol ?? null,
      Number(plan.needed),
    ),
  );
}

/** The rows of a started run's finish: what its start took of each ingredient. */
export function rowsFromLines(lines: ProductionOrder["lines"]): UsedRow[] {
  const taken = new Map<string, number>();
  for (const line of lines ?? []) {
    taken.set(
      line.child_template_id,
      (taken.get(line.child_template_id) ?? 0) + Number(line.consumed_qty),
    );
  }
  return [...taken].map(([templateId, qty]) => {
    const line = lines?.find((each) => each.child_template_id === templateId);
    return usedRow(
      templateId,
      line?.child_template_name ?? "—",
      line?.unit || null,
      qty,
    );
  });
}

/** The typed quantity, or null when the field holds none (blank, below 0). */
export function parseUsed(value: string | undefined): number | null {
  const text = typedDecimal(value ?? "");
  if (text === "") return null;
  const qty = Number(text);
  return Number.isFinite(qty) && qty >= 0 ? qty : null;
}

/** Whether any field holds something that is not a quantity of 0 or more. */
export function usedInvalid(rows: UsedRow[], values: UsedValues): boolean {
  return rows.some(
    (row) =>
      row.templateId in values && parseUsed(values[row.templateId]) === null,
  );
}

/** The ingredients typed as used in another quantity than the run takes. */
export function usedDifferences(
  rows: UsedRow[],
  values: UsedValues,
): UsedDifference[] {
  return rows.flatMap((row) => {
    const used = parseUsed(values[row.templateId]);
    return used === null || same(used / row.perStock, row.taken / row.perStock)
      ? []
      : [{ row, used }];
  });
}

/** What the closing sends: only the ingredients that differ, in stock units. */
export function usedPayload(
  rows: UsedRow[],
  values: UsedValues,
): UsedIngredient[] {
  return usedDifferences(rows, values).map(({ row, used }) => ({
    template_id: row.templateId,
    qty: (used / row.perStock).toFixed(PLACES),
  }));
}

/**
 * Ingredient → the quantity, in stock units, the run takes of it after what
 * was typed.
 */
export function usedAmounts(
  rows: UsedRow[],
  values: UsedValues,
): Record<string, number> {
  return Object.fromEntries(
    usedDifferences(rows, values).map(({ row, used }) => [
      row.templateId,
      used / row.perStock,
    ]),
  );
}
