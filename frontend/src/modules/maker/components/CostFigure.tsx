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
  /** The amount as the API sent it; null when nothing was computed at all. */
  value: string | number | null;
  /**
   * A cost per unit (per kilogram, per jar): complete or no answer. A total
   * with a priced part is still worth something; a rate per unit built from
   * part of the recipe is read as the price of the product and set a margin
   * against, so it refuses while any ingredient has no price.
   */
  perUnit?: boolean;
  /** A per-unit price (a suggested sale price) rather than a cost: a price
   *  below one currency unit keeps its places, like 0.125 a gram. */
  price?: boolean;
  /** A caller's own wording for the gap, when it can say more than this can. */
  note?: string;
  /**
   * Whether the figure announces the gap to assistive technology. True by
   * default — where the caller renders no note, the sr-only copy is the only
   * announcement the reader gets. Set false when this screen prints the gap
   * sentence visibly beside the figure (an amber card or a CostGapNote):
   * then the visible text is the announcement, and an sr-only repeat makes a
   * screen reader say the same sentence twice.
   */
  announce?: boolean;
  /**
   * The id of the element that prints the gap sentence visibly, when one
   * does — the caller's CostGapNote or amber card.
   *
   * This is the association a `title` could carry, and the reason no `title` is
   * set: a title is the one channel a touch screen never
   * opens and a screen reader announces inconsistently, while an
   * aria-describedby pointing at visible text is announced as the figure's
   * own description — the figure and its explanation travel together for
   * the reader, and the sentence is neither repeated nor hover-only.
   * The reference is emitted only while something is actually missing
   * (`unpriced > 0`) — exactly when the caller's note renders. With
   * nothing missing the note is null and the figure names nothing rather
   * than describing itself with an element that is not there.
   */
  describedBy?: string;
}

/**
 * Nothing priced and something unpriced: the sum has nothing in it. A cost
 * per unit refuses for any unpriced ingredient.
 */
function isRefused(
  { priced, unpriced }: CostGapProps,
  perUnit = false,
): boolean {
  return unpriced > 0 && (priced === 0 || perUnit);
}

/**
 * A cost, or a plain statement that there was nothing to add up.
 *
 * An ingredient with no rate contributes zero, so a formula nobody has
 * priced sums to zero and the screens printed that zero as a result: an
 * ingredient row reading "—" with a Total of "$0.00" under it, a UNIT COST
 * tile of "$0.00" beside a REFERENCE PRICE of "—", a production preview
 * announcing "0.00" directly above its own warning that no rates exist. Zero
 * is the one wrong answer here, because it reads as free to make and
 * somebody sets a margin against it.
 *
 * A figure with at least one known rate keeps its number — it is worth
 * something — marked with what it leaves out. A figure built from nothing
 * but unknowns refuses: that is not a small cost, it is no answer. A zero
 * from a fully priced formula stays a number, because it is a measurement.
 */
export function CostFigure({
  value,
  priced,
  unpriced,
  note,
  perUnit = false,
  price = false,
  announce = true,
  describedBy,
}: CostFigureProps) {
  const { t } = useTranslation("maker");
  const money = useMoney();
  // A cost per unit is money at the currency's places once it reaches the
  // smallest coin, keeping finer places only below it; a sale price is a
  // rate that keeps its places below one unit.
  const unitCost = useUnitCost();
  const unitPrice = useUnitPrice();
  const formatted = perUnit
    ? price
      ? unitPrice(value)
      : unitCost(value)
    : money(value);

  if (value === null || isRefused({ priced, unpriced }, perUnit)) {
    return (
      <>
        {/* The dash carries the description reference too: a refused figure
            is the case the gap sentence explains hardest. The reference goes
            out only while something is actually missing — that is exactly
            when the caller's note renders. With nothing missing the note is
            null, and a describedby naming a null element is the old dangling
            title in a subtler dialect. */}
        <span aria-describedby={unpriced > 0 ? describedBy : undefined}>—</span>
        {announce && unpriced > 0 && (
          // The dash alone does not say why, and this figure sits in a tile
          // whose caption belongs to the caller — so the sentence reaches a
          // screen reader here even where the caller renders no note.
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
 * The same sentence, for a caller that already has somewhere to put it.
 *
 * Returns null when every ingredient carried a rate. The production preview
 * has its own amber card for the gap; it should not say a second, different
 * thing next to the figure it explains.
 */
export function useCostGapSentence(): (gap: CostGapProps) => string | null {
  const { t } = useTranslation("maker");
  return (gap) => (gap.unpriced === 0 ? null : gapSentence(t, gap));
}

/**
 * The visible half of the same statement, for the caption line of a tile.
 *
 * Renders nothing when every ingredient carried a rate, so a caller can
 * place it unconditionally. Give the id it renders to the figures it
 * explains (`CostFigure`'s `describedBy`), so the reader gets the figure
 * and its explanation as one announcement.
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
  /**
   * The ingredients the figure leaves out, when the caller can name them.
   * A count says how many are missing; the names say which line to price.
   */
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
