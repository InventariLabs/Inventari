import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { useMoney, useUnitCost, useUnitPrice } from "@/hooks/useMoney";

interface CostGapProps {
  /** Ingredients that carried a rate and are inside the figure. */
  priced: number;
  /** Ingredients that carried none and contributed zero to it. */
  unpriced: number;
}

interface CostFigureProps extends CostGapProps {
  /** As the API sent it; null when nothing was computed. */
  value: string | number | null;
  /**
   * A cost per unit (per kilogram, per jar). It refuses while any ingredient
   * has no price: a partial rate would be read as the price of the product.
   */
  perUnit?: boolean;
  /** A per-unit price (a suggested sale price) rather than a cost: below one
   * currency unit it keeps its places, like 0.125 a gram. */
  price?: boolean;
  /** The unit of a `perUnit` figure, already in the reader's language: prints
   * "7.95 per kg". A refused figure stays a bare dash. */
  unit?: string;
  /** A caller's own wording for the gap. */
  note?: string;
  /**
   * Whether the figure announces the gap to assistive technology. Set false
   * when the screen prints the gap sentence beside the figure (an amber card or
   * a CostGapNote), or a screen reader says it twice.
   */
  announce?: boolean;
  /**
   * The id of the element that prints the gap sentence visibly (a CostGapNote
   * or an amber card). An aria-describedby rather than a `title`, which a touch
   * screen never opens and screen readers announce inconsistently. Emitted only
   * while `unpriced > 0`: otherwise the note renders nothing to point at.
   */
  describedBy?: string;
}

/**
 * Nothing priced and something unpriced. A cost per unit refuses for any
 * unpriced ingredient.
 */
function isRefused(
  { priced, unpriced }: CostGapProps,
  perUnit = false,
): boolean {
  return unpriced > 0 && (priced === 0 || perUnit);
}

/**
 * A cost, or a dash where there was nothing to add up.
 *
 * An ingredient with no rate contributes zero, so an unpriced formula sums to a
 * zero that reads as free to make. With at least one known rate the number
 * stays, marked with what it leaves out. A zero from a fully priced formula
 * stays a number, because it is a measurement.
 */
export function CostFigure({
  value,
  priced,
  unpriced,
  note,
  perUnit = false,
  price = false,
  unit,
  announce = true,
  describedBy,
}: CostFigureProps) {
  const { t } = useTranslation("maker");
  const money = useMoney();
  // A cost per unit has the currency's places, finer only below the smallest
  // coin; a sale price keeps its places below one unit.
  const unitCost = useUnitCost();
  const unitPrice = useUnitPrice();
  const amount = perUnit
    ? price
      ? unitPrice(value)
      : unitCost(value)
    : money(value);
  const formatted = unit ? t("detail.card.unitCost", { amount, unit }) : amount;

  if (value === null || isRefused({ priced, unpriced }, perUnit)) {
    return (
      <>
        {/* The dash carries the reference too, and only while something is
            missing: the caller's note renders nothing otherwise. */}
        <span aria-describedby={unpriced > 0 ? describedBy : undefined}>—</span>
        {announce && unpriced > 0 && (
          // The dash alone does not say why, so the sentence reaches a screen
          // reader here even where the caller renders no note.
          <span className="sr-only">
            {note ?? gapSentence(t, { priced, unpriced }, perUnit)}
          </span>
        )}
      </>
    );
  }

  if (unpriced === 0) {
    return <>{formatted}</>;
  }

  const sentence = note ?? gapSentence(t, { priced, unpriced });
  return (
    <span
      className="inline-flex items-baseline gap-1"
      title={announce ? sentence : undefined}
      aria-describedby={describedBy}
    >
      {formatted}
      <AlertTriangle
        size={13}
        aria-hidden
        className="shrink-0 self-center text-amber-600 dark:text-amber-400"
      />
      {announce && <span className="sr-only">{sentence}</span>}
    </span>
  );
}

function gapSentence(
  t: (key: string, options: { count: number }) => string,
  { priced, unpriced }: CostGapProps,
  perUnit = false,
): string {
  if (isRefused({ priced, unpriced })) {
    return t("cost.gap.none", { count: unpriced });
  }
  return perUnit
    ? t("cost.gap.perUnit", { count: unpriced })
    : t("cost.gap.partial", { count: unpriced });
}

/**
 * The gap sentence for a caller that places it itself; null when every
 * ingredient carried a rate.
 */
export function useCostGapSentence(): (gap: CostGapProps) => string | null {
  const { t } = useTranslation("maker");
  return (gap) => (gap.unpriced === 0 ? null : gapSentence(t, gap));
}

/**
 * The visible gap sentence, for the caption line of a tile. Renders nothing
 * when every ingredient carried a rate. Give its id to the figures it explains
 * (`CostFigure`'s `describedBy`).
 */
export function CostGapNote({
  priced,
  unpriced,
  id,
  perUnit = false,
  names,
}: CostGapProps & {
  id?: string;
  /** The note explains a refused cost per unit beside a partial total. */
  perUnit?: boolean;
  /** The ingredients the figure leaves out, when the caller can name them. */
  names?: string[];
}) {
  const { t } = useTranslation("maker");

  if (unpriced === 0) return null;

  const named = (names ?? []).filter(Boolean);
  return (
    <p id={id} className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
      {perUnit && !isRefused({ priced, unpriced })
        ? t("cost.gap.perUnitAndTotal", { count: unpriced })
        : gapSentence(t, { priced, unpriced })}
      {named.length > 0 && (
        <span className="block">
          {t("cost.missingPrices", { names: named.join(", ") })}
        </span>
      )}
    </p>
  );
}
