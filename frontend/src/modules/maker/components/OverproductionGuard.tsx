import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/module-sdk";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import {
  aboveInputExtra,
  overproductionExtra,
  serverQty,
} from "@/modules/maker/lib/overproduction";
import {
  usedDifferences,
  type UsedRow,
  type UsedValues,
} from "@/modules/maker/lib/usedIngredients";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** What the question measures a closing quantity against. */
export interface OverproductionBasis {
  /** What the run was planned — or, from its ingredients, estimated — to give. */
  planned_qty: string | number | null | undefined;
  output_uom_symbol: string | null | undefined;
  /** The planned quantity is the ingredients' estimate, not a target. */
  fromIngredients: boolean;
  /** What went in, in the output's own unit; null when nothing weighs it. */
  put_in_qty?: string | number | null;
}

/** The used quantities a closing states, as typed. */
interface UsedAmounts {
  rows: UsedRow[];
  values: UsedValues;
}

/**
 * What went into the run after the closing states less — or more — of an
 * ingredient than it took: each difference moves the bound by what that
 * ingredient's own quantity gives. Falls back to the stored figure when a
 * changed line has nothing to weigh it by.
 */
function putInAfterUsed(
  order: ProductionOrder,
  used: UsedAmounts | undefined,
): string | number | null | undefined {
  const stored = order.from_ingredients?.put_in_qty;
  if (stored == null || used === undefined || used.rows.length === 0) {
    return stored;
  }
  // By the product taken: one that filled two lines is a single row of the
  // closing, and what it gave is both lines together.
  const gave = new Map<string, number>();
  for (const line of order.from_ingredients?.ingredients ?? []) {
    gave.set(
      line.template_id,
      (gave.get(line.template_id) ?? 0) + Number(line.put_in_qty ?? NaN),
    );
  }
  let total = Number(stored);
  if (!Number.isFinite(total)) return stored;
  for (const { row, used: amount } of usedDifferences(used.rows, used.values)) {
    const productPutIn = gave.get(row.templateId) ?? NaN;
    const start = row.taken / row.perStock;
    if (!Number.isFinite(productPutIn) || !(start > 0)) {
      return stored;
    }
    total += productPutIn * (amount / row.perStock / start - 1);
  }
  return serverQty(total);
}

/** The basis a stored run's closing dialogs judge a quantity against. */
export function runOverproductionBasis(
  order: ProductionOrder,
  used?: UsedAmounts,
): OverproductionBasis {
  return {
    planned_qty: order.planned_qty,
    output_uom_symbol: order.output_uom_symbol,
    fromIngredients: Boolean(order.from_ingredients),
    put_in_qty: putInAfterUsed(order, used),
  };
}

/**
 * The question a closing quantity far above what the run can give has to
 * answer: it names the extra quantity, says the ingredients stay as planned,
 * and holds the dialog's confirm button until the person ticks the box for
 * that very quantity — typing another number asks again.
 *
 * A run planned by its output is measured against the plan. A run sized by
 * its ingredients has an estimate rather than a target, so it is measured
 * against that estimate and against what went in: an output past its input is
 * a slip whatever the recipe's yield says.
 *
 * Shared by every path that closes a run, since the rule behind it is one.
 */
export function useOverproductionGuard(
  basis: OverproductionBasis,
  typed: string,
) {
  const { t } = useTranslation("maker");
  const [acknowledged, setAcknowledged] = useState("");
  const value = typed.trim();
  // The estimate of a run from ingredients is what they give, not a target;
  // the weight put in is the most it can give either way.
  const estimateExtra = overproductionExtra(basis.planned_qty, typed);
  const inputExtra = basis.fromIngredients
    ? aboveInputExtra(basis.put_in_qty, typed)
    : null;
  // The tick belongs to the question as asked: another output quantity — or
  // another amount put in, which moves the input bound — asks again.
  const mark = inputExtra === null ? value : `${value}|${inputExtra}`;

  // An emptied field (a dialog opened afresh) forgets the tick.
  useEffect(() => {
    if (value === "") setAcknowledged("");
  }, [value]);

  const notice: ReactNode =
    estimateExtra === null && inputExtra === null ? null : (
      <div
        role="alert"
        className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 space-y-2"
        data-testid="maker-overproduction-notice"
      >
        {estimateExtra !== null && (
          <p>
            {basis.fromIngredients
              ? t("overproduction.estimateWarning", {
                  extra: formatQuantityLocalized(
                    t,
                    estimateExtra,
                    basis.output_uom_symbol,
                  ),
                  estimate: formatQuantityLocalized(
                    t,
                    basis.planned_qty,
                    basis.output_uom_symbol,
                  ),
                })
              : t("overproduction.warning", {
                  extra: formatQuantityLocalized(
                    t,
                    estimateExtra,
                    basis.output_uom_symbol,
                  ),
                  planned: formatQuantityLocalized(
                    t,
                    basis.planned_qty,
                    basis.output_uom_symbol,
                  ),
                })}
          </p>
        )}
        {inputExtra !== null && (
          <p>
            {t("overproduction.inputWarning", {
              extra: formatQuantityLocalized(
                t,
                inputExtra,
                basis.output_uom_symbol,
              ),
              input: formatQuantityLocalized(
                t,
                basis.put_in_qty,
                basis.output_uom_symbol,
              ),
            })}
          </p>
        )}
        <Checkbox
          label={t("overproduction.confirm")}
          checked={acknowledged === mark}
          onChange={(e) => setAcknowledged(e.target.checked ? mark : "")}
          data-testid="maker-overproduction-confirm"
        />
      </div>
    );

  return {
    notice,
    /** True while the quantity needs a tick that has not been given. */
    blocked:
      (estimateExtra !== null || inputExtra !== null) && acknowledged !== mark,
    /** Forget a tick that belonged to an earlier opening. */
    reset: () => setAcknowledged(""),
  };
}
