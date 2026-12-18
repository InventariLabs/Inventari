import { useTranslation } from "react-i18next";
import { CostFigure } from "@/modules/maker/components/CostFigure";

interface UnitCostValueProps {
  /** The id of a visible sentence about the gap, when the caller prints one. */
  describedBy?: string;
  /** What the last completed run cost per unit; null when there was no run. */
  value: string | null;
  /** How many of that run's ingredients had no purchase rate. */
  uncosted: number;
  /** Overrides the "last run" wording of the unpriced note — an estimate is
   *  not a run, and its missing rates are not the last run's. */
  note?: string;
}

/**
 * What the last run cost, or a plain statement that nobody knows.
 *
 * The catalog told the same story two ways. "Unit cost —" when no run had
 * happened, and "Unit cost $0.00" when one had but none of its ingredients
 * carried a purchase price — completion prices an unknown ingredient at zero
 * so the run can finish, and the zero travelled all the way to the card as
 * though it were a measurement. The second reading is the dangerous one: it
 * says the product is free to make, and somebody sets a margin on it.
 *
 * A cost per unit is complete or no answer: a sausage with four unpriced
 * ingredients read "0.12 zł" per kilogram, and a rate like that is set a
 * margin against. While any ingredient has no price the figure is "—" with
 * the sentence that says how many.
 */
export function UnitCostValue({
  value,
  uncosted,
  note,
  describedBy,
}: UnitCostValueProps) {
  const { t } = useTranslation("maker");

  // One rule, one place: `CostFigure` refuses a figure that no known rate
  // contributed to. The catalog counts what the run left unpriced but not
  // what it priced, so a non-zero total is the evidence that something was —
  // an ingredient priced at a real rate cannot sum to nothing.
  const priced = value !== null && Number(value) !== 0 ? 1 : 0;

  return (
    <CostFigure
      value={value}
      priced={priced}
      unpriced={uncosted}
      note={note ?? t("catalog.unitCostIncomplete", { count: uncosted })}
      perUnit
      announce={describedBy === undefined}
      describedBy={describedBy}
    />
  );
}
