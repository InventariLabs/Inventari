import type { CostBreakdownResponse } from "@/modules/maker/types/maker";

export interface OverheadPart {
  kind: "fixed" | "labour";
  cost: string;
  /** Share of `total_cost`, like each ingredient's own. */
  percentage: string | null;
}

/**
 * The parts of `total_cost` that are not ingredients: fixed costs and labour,
 * each only when the formula has it. With them the listed parts add up to the
 * total.
 */
export function overheadParts(
  breakdown: CostBreakdownResponse,
): OverheadPart[] {
  const total = Number(breakdown.total_cost);
  const parts: [OverheadPart["kind"], string][] = [
    ["fixed", breakdown.fixed_cost],
    ["labour", breakdown.labour_cost],
  ];
  return parts
    .filter(([, cost]) => Number(cost) > 0)
    .map(([kind, cost]) => ({
      kind,
      cost,
      percentage: total > 0 ? ((Number(cost) / total) * 100).toFixed(2) : null,
    }));
}
