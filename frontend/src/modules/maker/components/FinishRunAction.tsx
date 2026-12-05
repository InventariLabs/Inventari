import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DateInput } from "@/components/ui/DateInput";
import { PastDayNote } from "@/modules/maker/components/PastDayNote";
import { Input } from "@/components/ui/Input";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { Disclosure, QUANTITY_STEP } from "@/module-sdk";
import {
  formatDecimalQty,
  formatQuantityValue,
  todayIso,
} from "@/utils/formatters";
import { BestBeforeField } from "@/modules/maker/components/BestBeforeField";
import { RunBatchField } from "@/modules/maker/components/RunBatchField";
import { useOverproductionGuard } from "@/modules/maker/components/OverproductionGuard";
import { useProposedBestBefore } from "@/modules/maker/hooks/useProposedBestBefore";
import { useFinishProduction } from "@/modules/maker/hooks/useProduction";
import { useUsedIngredients } from "@/modules/maker/hooks/useUsedIngredients";
import { UsedIngredientsFields } from "@/modules/maker/components/UsedIngredientsFields";
import { rowsFromLines } from "@/modules/maker/lib/usedIngredients";
import { closingLoss } from "@/modules/maker/lib/closingLoss";
import { weight } from "@/modules/maker/lib/weight";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/**
 * "Finish run" on a run in progress: the quantity the whole run made — the
 * portions already on the shelf included — the day it closed, the batch,
 * and what each ingredient really used, starting at what the start took.
 * What is still to come out of it is put on the shelf now, an ingredient used
 * beyond the start is taken and one used less goes back, and the run takes
 * the cost it ended up with.
 *
 * The quantity is asked, never taken from the plan. Only a run with portions
 * may leave it empty: it then made what its portions add up to, and the field
 * says so.
 *
 * Asked first is what was weighed; under it, what went in, what came out and
 * the loss against the one the recipe expects, then the use-by. Corrections
 * of what each ingredient used are folded away: most batches use what the
 * start took.
 */
export function FinishRunAction({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  const finish = useFinishProduction();
  const [asking, setAsking] = useState(false);
  const [qty, setQty] = useState("");
  const [day, setDay] = useState(todayIso());
  const [lot, setLot] = useState("");
  const bestBefore = useProposedBestBefore(day, order.shelf_life_days);
  const overproduction = useOverproductionGuard(order, qty);
  const portions = order.portions ?? [];
  const portionsSum = formatQuantityLocalized(
    t,
    String(portions.reduce((sum, portion) => sum + Number(portion.qty), 0)),
    order.output_uom_symbol,
  );
  const hasQty = qty.trim() === "" ? portions.length > 0 : Number(qty) > 0;
  const used = useUsedIngredients(
    useMemo(() => rowsFromLines(order.lines), [order.lines]),
    order.consumption_rule,
  );
  const made =
    qty.trim() === ""
      ? portions.reduce((sum, portion) => sum + Number(portion.qty), 0)
      : Number(qty);
  const loss = closingLoss(order, used.amounts, made);
  const heading = [order.output_template_name, order.output_lot_name]
    .filter(Boolean)
    .join(" · ");

  // Every opening starts from empty fields: a refused or cancelled attempt
  // leaves nothing behind to be confirmed again by accident.
  function open() {
    setQty("");
    setDay(todayIso());
    setLot(order.output_lot_name ?? "");
    bestBefore.reset();
    used.reset();
    setAsking(true);
  }

  // The dialog waits for the answer: a refusal stays inside it, with the
  // fields as typed, instead of closing over a toast.
  async function confirm() {
    await finish.mutateAsync({
      orderId: order.id,
      data: {
        actual_qty: qty.trim() || undefined,
        finished_on: day || undefined,
        output_lot_name: lot.trim() || undefined,
        best_before: bestBefore.value || undefined,
        ...(used.payload.length > 0 && {
          used: used.payload,
          confirm_difference: used.confirmDifference,
        }),
      },
    });
    setAsking(false);
    toast.success(t("progress.finishSuccess"));
  }

  return (
    <>
      <Button
        leftIcon={<CheckCircle2 size={16} />}
        disabled={finish.isPending}
        onClick={open}
        data-testid="maker-detail-finish-button"
      >
        {t("progress.finish")}
      </Button>
      <ConfirmDialog
        open={asking}
        title={t("progress.finish")}
        message={heading || t("progress.finishConfirm.description")}
        confirmLabel={t("progress.finish")}
        cancelLabel={t("create.cancel")}
        variant="default"
        confirmDisabled={
          !hasQty || overproduction.blocked || used.invalid || used.blocked
        }
        errorFallback={t("progress.finishFailed")}
        onConfirm={confirm}
        onCancel={() => setAsking(false)}
      >
        <div className="space-y-3 py-2 max-h-[55vh] overflow-y-auto pr-1">
          <Input
            label={t("progress.finishQty")}
            suffix={unitLabel(t, order.output_uom_symbol) || undefined}
            type="number"
            step={QUANTITY_STEP}
            min="0"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            placeholder={portions.length > 0 ? portionsSum : undefined}
            data-testid="maker-finish-actual-qty-input"
          />
          <p className="text-xs text-on-muted">
            {portions.length > 0
              ? t("progress.finishQtyPortions", { sum: portionsSum })
              : t("progress.finishQtyHint")}
          </p>
          {loss && (
            <p
              className="rounded-lg border border-border bg-surface-raised p-3 text-sm text-on"
              data-testid="maker-finish-loss"
            >
              {lossSentence(t, loss, order.expected_loss_pct)}
            </p>
          )}
          {overproduction.notice}
          <BestBeforeField
            id="maker-finish-best-before"
            value={bestBefore.value}
            onChange={bestBefore.set}
            min={day || undefined}
            shelfLifeDays={order.shelf_life_days}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <DateInput
                label={t("progress.finishDay")}
                value={day}
                max={todayIso()}
                onChange={setDay}
              />
              <PastDayNote day={day} />
            </div>
            <RunBatchField
              id="maker-finish-batch"
              value={lot}
              onChange={setLot}
              day={day}
              named={Boolean(order.output_lot_name)}
            />
          </div>
          {used.rows.length > 0 && (
            <Disclosure
              title={t("progress.usedFold")}
              data-testid="maker-finish-used-fold"
            >
              <UsedIngredientsFields used={used} finishing />
            </Disclosure>
          )}
        </div>
      </ConfirmDialog>
    </>
  );
}

/**
 * "1.95 kg went in, 1.45 kg came out: a processing loss of 25.6% (25%
 * expected)." — the expected part only where the recipe expects one.
 */
function lossSentence(
  t: TFunction<"maker">,
  loss: NonNullable<ReturnType<typeof closingLoss>>,
  expected: string | null | undefined,
): string {
  const percent = (value: number | string) =>
    formatQuantityValue(formatDecimalQty(String(value), 1));
  const values = {
    in: weight(t, loss.inG),
    out: weight(t, loss.outG),
    percent: percent(loss.percent),
  };
  return expected == null
    ? t("progress.lossSentence", values)
    : t("progress.lossSentenceExpected", {
        ...values,
        expected: percent(expected),
      });
}
