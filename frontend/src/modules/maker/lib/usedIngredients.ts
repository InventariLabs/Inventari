import type {
  IngredientBatchPlan,
  ProductionOrder,
  UsedIngredient,
} from "@/modules/maker/types/maker";

/**
 * One ingredient a closing run lists: what the run takes of it, in its stock
 * unit — the figure the field starts from.
 */
export interface UsedRow {
  templateId: string;
  name: string;
  unit: string | null;
  taken: number;
}

/** Ingredient → what the person typed as really used. */
export type UsedValues = Record<string, string>;

/** An ingredient typed as used in another quantity than the run takes. */
export interface UsedDifference {
  row: UsedRow;
  used: number;
}

/** The places the server compares a quantity at: the run's lines keep four. */
const PLACES = 4;

function same(a: number, b: number): boolean {
  return a.toFixed(PLACES) === b.toFixed(PLACES);
}

/** The rows of a draft's closing: one per ingredient of its batch plan. */
export function rowsFromPlans(plans: IngredientBatchPlan[]): UsedRow[] {
  return plans.map((plan) => ({
    templateId: plan.template_id,
    name: plan.template_name ?? "—",
    unit: plan.uom_symbol ?? null,
    taken: Number(plan.needed),
  }));
}

/** The rows of a started run's finish: what its start took of each ingredient. */
export function rowsFromLines(lines: ProductionOrder["lines"]): UsedRow[] {
  const rows = new Map<string, UsedRow>();
  for (const line of lines ?? []) {
    const row = rows.get(line.child_template_id);
    if (row) row.taken += Number(line.consumed_qty);
    else
      rows.set(line.child_template_id, {
        templateId: line.child_template_id,
        name: line.child_template_name ?? "—",
        unit: line.unit || null,
        taken: Number(line.consumed_qty),
      });
  }
  return [...rows.values()];
}

/** The typed quantity, or null when the field holds none (blank, below 0). */
export function parseUsed(value: string | undefined): number | null {
  const text = (value ?? "").trim();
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
    return used === null || same(used, row.taken) ? [] : [{ row, used }];
  });
}

/** What the closing sends: only the ingredients that differ. */
export function usedPayload(
  rows: UsedRow[],
  values: UsedValues,
): UsedIngredient[] {
  return usedDifferences(rows, values).map(({ row, used }) => ({
    template_id: row.templateId,
    qty: used.toFixed(PLACES),
  }));
}

/** Ingredient → the quantity the run takes of it after what was typed. */
export function usedAmounts(
  rows: UsedRow[],
  values: UsedValues,
): Record<string, number> {
  return Object.fromEntries(
    usedDifferences(rows, values).map(({ row, used }) => [
      row.templateId,
      used,
    ]),
  );
}
