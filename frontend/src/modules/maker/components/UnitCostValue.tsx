import { useTranslation } from "react-i18next";
import { CostFigure } from "@/modules/maker/components/CostFigure";

interface UnitCostValueProps {
  /** The id of a visible sentence about the gap, when the caller prints one. */
  describedBy?: string;
  /** What the last completed run cost per unit; null when there was no run. */
  value: string | null;
  /** How many of that run's ingredients had no purchase rate. */
  uncosted: number;
  /** Overrides the "last run" wording of the unpriced note, for an estimate. */
  note?: string;
  /** The unit the cost is for, in the reader's language. */
  unit?: string;
}

/**
 * What the last run cost per unit, or "—" with the sentence that says how many
 * ingredients have no price. Completion prices an unknown ingredient at zero so
 * the run can finish; shown as a cost, that reads as free or too cheap to make.
 */
export function UnitCostValue({
  value,
  uncosted,
  note,
  describedBy,
  unit,
}: UnitCostValueProps) {
  const { t } = useTranslation("maker");

  // `CostFigure` refuses a figure no known rate contributed to. The catalog
  // counts what the run left unpriced but not what it priced, so a non-zero
  // total is the evidence that something was.
  const priced = value !== null && Number(value) !== 0 ? 1 : 0;

  return (
    <CostFigure
      value={value}
      priced={priced}
      unpriced={uncosted}
      note={note ?? t("catalog.unitCostIncomplete", { count: uncosted })}
      perUnit
      unit={unit}
      announce={describedBy === undefined}
      describedBy={describedBy}
    />
  );
}
