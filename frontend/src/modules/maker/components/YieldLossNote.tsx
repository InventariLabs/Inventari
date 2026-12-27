import { formatQuantityValue } from "@/utils/formatters";

interface YieldLossNoteProps {
  /** `yield_loss_pct` of a BOM line, as the API returns it. */
  pct: number | string | null | undefined;
}

/**
 * The yield-loss annotation next to a BOM line quantity, always with a plus:
 * the backend computes `effective_qty = qty_per_batch * (1 + yield_loss_pct /
 * 100)`, so 10% loss means ten percent *more* material leaves stock. Renders
 * nothing at zero.
 */
export function YieldLossNote({ pct }: YieldLossNoteProps) {
  const value = Number(pct);
  if (!Number.isFinite(value) || value === 0) return null;

  return (
    <span className="text-xs text-on-muted">+{formatQuantityValue(pct)}%</span>
  );
}
