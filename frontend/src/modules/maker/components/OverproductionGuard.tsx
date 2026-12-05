import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/module-sdk";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import {
  aboveInputExtra,
  overproductionExtra,
} from "@/modules/maker/lib/overproduction";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/**
 * The question a closing quantity far above what the run can give has to
 * answer: it names the extra quantity, says the ingredients stay as planned,
 * and holds the dialog's confirm button until the person ticks the box for
 * that very quantity — typing another number asks again.
 *
 * A run planned by its output is measured against the plan. A run sized by
 * its ingredients has an estimate rather than a target, so it is measured
 * against that estimate and against what went in: nothing comes out that did
 * not go in.
 *
 * Shared by the two dialogs that close a run, since the rule behind it is one.
 */
export function useOverproductionGuard(order: ProductionOrder, typed: string) {
  const { t } = useTranslation("maker");
  const [acknowledged, setAcknowledged] = useState("");
  const value = typed.trim();
  // The estimate of a run from ingredients is what they give, not a target;
  // the weight put in is the most it can give either way.
  const estimateExtra = overproductionExtra(order.planned_qty, typed);
  const inputExtra = order.from_ingredients
    ? aboveInputExtra(order.from_ingredients.put_in_qty, typed)
    : null;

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
            {order.from_ingredients
              ? t("overproduction.estimateWarning", {
                  extra: formatQuantityLocalized(
                    t,
                    estimateExtra,
                    order.output_uom_symbol,
                  ),
                  estimate: formatQuantityLocalized(
                    t,
                    order.planned_qty,
                    order.output_uom_symbol,
                  ),
                })
              : t("overproduction.warning", {
                  extra: formatQuantityLocalized(
                    t,
                    estimateExtra,
                    order.output_uom_symbol,
                  ),
                  planned: formatQuantityLocalized(
                    t,
                    order.planned_qty,
                    order.output_uom_symbol,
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
                order.output_uom_symbol,
              ),
              input: formatQuantityLocalized(
                t,
                order.from_ingredients?.put_in_qty,
                order.output_uom_symbol,
              ),
            })}
          </p>
        )}
        <Checkbox
          label={t("overproduction.confirm")}
          checked={acknowledged === value}
          onChange={(e) => setAcknowledged(e.target.checked ? value : "")}
          data-testid="maker-overproduction-confirm"
        />
      </div>
    );

  return {
    notice,
    /** True while the quantity needs a tick that has not been given. */
    blocked:
      (estimateExtra !== null || inputExtra !== null) && acknowledged !== value,
  };
}
