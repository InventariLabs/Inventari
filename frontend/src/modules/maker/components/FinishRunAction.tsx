import { useImperativeHandle, useMemo, useState, type Ref } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DateInput } from "@/components/ui/DateInput";
import { PastDayNote } from "@/modules/maker/components/PastDayNote";
import { Input } from "@/components/ui/Input";
import { unitLabel } from "@/lib/i18nHelpers";
import { Checkbox, keepsUntil, useFormGuard } from "@/module-sdk";
import { Disclosure } from "@/modules/shared/components/Disclosure";
import {
  formatDecimalQty,
  formatQuantityValue,
  todayIso,
  typedDecimal,
} from "@/utils/formatters";
import { BestBeforeField } from "@/modules/maker/components/BestBeforeField";
import { HoldNote } from "@/modules/maker/components/HoldNote";
import { RunBatchField } from "@/modules/maker/components/RunBatchField";
import {
  runOverproductionBasis,
  useOverproductionGuard,
} from "@/modules/maker/components/OverproductionGuard";
import { heldBatchNamed } from "@/modules/maker/lib/runBatches";
import { useProposedBestBefore } from "@/modules/maker/hooks/useProposedBestBefore";
import { useFinishProduction } from "@/modules/maker/hooks/useProduction";
import { useUsedIngredients } from "@/modules/maker/hooks/useUsedIngredients";
import {
  UsedConfirmation,
  UsedIngredientsFields,
} from "@/modules/maker/components/UsedIngredientsFields";
import { rowsFromLines } from "@/modules/maker/lib/usedIngredients";
import { closingLoss } from "@/modules/maker/lib/closingLoss";
import type { RunActionHandle } from "@/modules/maker/lib/runActionHandle";
import { lossFigure } from "@/modules/maker/lib/lossFigure";
import { sentenceQuantity } from "@/modules/maker/lib/quantityText";
import { weight } from "@/modules/maker/lib/weight";
import type { ProductionOrder, RunBatch } from "@/modules/maker/types/maker";

/**
 * The quantity a finish states: what was typed, else what the portions add
 * up to. A run with neither has stated nothing, which asks nothing.
 */
function statedClosingQty(
  typed: string,
  portionsMade: number,
  portionCount: number,
): string {
  if (typed.trim() !== "") return typed;
  return portionCount > 0 ? formatDecimalQty(portionsMade) : "";
}

/** Why the typed quantity does not close the run, if it does not. */
function closingQtyFault(
  typed: string,
  portionCount: number,
): "missing" | "refused" | null {
  if (typed.trim() === "") return portionCount > 0 ? null : "missing";
  return Number(typed) > 0 ? null : "refused";
}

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
export function FinishRunAction({
  order,
  handle,
}: {
  order: ProductionOrder;
  /** Given by a caller that offers the step itself: no button is drawn. */
  handle?: Ref<RunActionHandle>;
}) {
  const { t } = useTranslation("maker");
  const finish = useFinishProduction();
  const [asking, setAsking] = useState(false);
  // Kept as typed, decimal comma and all, for the field; read as the API
  // writes a number everywhere else.
  const [qtyText, setQty] = useState("");
  const qty = typedDecimal(qtyText);
  const [day, setDay] = useState(todayIso());
  const [lot, setLot] = useState("");
  const [acknowledged, setAcknowledged] = useState("");
  const bestBefore = useProposedBestBefore(day, order.shelf_life_days);
  const portions = order.portions ?? [];
  const portionsMade = portions.reduce(
    (sum, portion) => sum + Number(portion.qty),
    0,
  );
  const portionsSum = sentenceQuantity(
    t,
    String(portionsMade),
    order.output_uom_symbol,
  );
  // What the whole run made: what was typed, else what the portions add up
  // to, else — for a run with none — the plan. Only the quantity beyond the
  // portions comes out now; everything else is already on the shelf.
  const totalMade =
    qty.trim() === ""
      ? portions.length > 0
        ? portionsMade
        : Number(order.planned_qty)
      : Number(qty);
  const filesOutput =
    Number.isFinite(totalMade) && totalMade - portionsMade > 0;
  const qtyFault = closingQtyFault(qty, portions.length);
  const used = useUsedIngredients(
    useMemo(() => rowsFromLines(order.lines), [order.lines]),
    order.consumption_rule,
  );
  const made = qty.trim() === "" ? portionsMade : Number(qty);
  // An empty field with no portions judges nothing: a run from ingredients
  // has an estimate rather than a planned output.
  const overproduction = useOverproductionGuard(
    runOverproductionBasis(order, used),
    statedClosingQty(qty, portionsMade, portions.length),
  );
  // What the closing will name: an empty field keeps the batch the run was
  // planned with. While that batch is one the stock is held back from,
  // finishing into it puts what is left under the same hold.
  const ownBatch = (order.output_lot_name ?? "").trim();
  const effectiveLot = lot.trim() || ownBatch;
  const heldBatch = useMemo(
    () => (filesOutput ? heldBatchNamed(order, effectiveLot) : null),
    [filesOutput, effectiveLot, order],
  );

  const holdsWork = finishHoldsWork(order, {
    qty,
    lot,
    day,
    acknowledged,
    bestBefore: bestBefore.value,
    usedTyped: Object.keys(used.values).length > 0,
  });
  useFormGuard(asking && holdsWork, t("create.guardName"));

  // With nothing on the shelf yet the plan is all there is to hold the
  // figure against; a run from ingredients has an estimate instead.
  const planned = sentenceQuantity(
    t,
    order.planned_qty,
    order.output_uom_symbol,
  );
  let qtyHint = order.from_ingredients
    ? t("progress.finishQtyEstimated", { planned })
    : t("progress.finishQtyHint", { planned });
  if (portions.length > 0) {
    qtyHint = t("progress.finishQtyPortions", { sum: portionsSum });
  }

  // Every opening starts from empty fields: a refused or cancelled attempt
  // leaves nothing behind to be confirmed again by accident.
  function open() {
    setQty("");
    setDay(todayIso());
    setLot(order.output_lot_name ?? "");
    setAcknowledged("");
    bestBefore.reset();
    used.reset();
    overproduction.reset();
    setAsking(true);
  }

  useImperativeHandle(handle, () => ({ open }));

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
      {!handle && (
        <Button
          leftIcon={<CheckCircle2 size={16} />}
          disabled={finish.isPending}
          onClick={open}
          data-testid="maker-detail-finish-button"
        >
          {t("progress.finish")}
        </Button>
      )}
      <ConfirmDialog
        open={asking}
        title={t("progress.finish")}
        message={runHeading(order) || t("progress.finishConfirm.description")}
        confirmLabel={t("progress.finish")}
        cancelLabel={t("create.cancel")}
        variant="default"
        confirmDisabled={
          qtyFault !== null ||
          overproduction.blocked ||
          used.invalid ||
          used.blocked ||
          (heldBatch !== null && acknowledged !== effectiveLot)
        }
        missing={qtyFault === "missing" ? [t("progress.finishQty")] : []}
        errorFallback={t("progress.finishFailed")}
        onConfirm={confirm}
        onCancel={() => setAsking(false)}
      >
        {/* The fields scroll. What the confirm button waits for, and would
            be out of view among them, stays beside the buttons. */}
        <div className="flex max-h-[55vh] flex-col gap-3 py-2">
          <div className="min-h-0 space-y-3 overflow-y-auto pr-1">
            <Input
              label={t("progress.finishQty")}
              aria-required={portions.length === 0}
              // A note, not an error: "0" is also how "0.5" starts.
              description={
                qtyFault === "refused"
                  ? t("detail.completeConfirm.actualQtyPositive")
                  : undefined
              }
              suffix={unitLabel(t, order.output_uom_symbol) || undefined}
              inputMode="decimal"
              value={qtyText}
              onChange={(e) => setQty(e.target.value)}
              // The suffix names the unit; the figure stands alone beside it.
              placeholder={
                portions.length > 0
                  ? formatQuantityValue(String(portionsMade))
                  : undefined
              }
              data-testid="maker-finish-actual-qty-input"
            />
            <p className="text-xs text-on-muted">{qtyHint}</p>
            <ClosingLossNote order={order} used={used.amounts} made={made} />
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
                <UsedIngredientsFields
                  used={used}
                  finishing
                  confirmationElsewhere
                />
              </Disclosure>
            )}
          </div>
          {heldBatch && (
            <HeldBatchConfirm
              batch={heldBatch}
              checked={acknowledged === effectiveLot}
              onChange={(checked) =>
                setAcknowledged(checked ? effectiveLot : "")
              }
            />
          )}
          <UsedConfirmation used={used} />
        </div>
      </ConfirmDialog>
    </>
  );
}

/**
 * Typed work in the dialog is what the command palette would throw away
 * when it starts a navigation over it; the run's own page behind the dialog
 * is what the person leaves. An untouched dialog asks nothing.
 */
function finishHoldsWork(
  order: ProductionOrder,
  typed: {
    qty: string;
    lot: string;
    day: string;
    acknowledged: string;
    bestBefore: string;
    usedTyped: boolean;
  },
): boolean {
  return (
    typed.qty.trim() !== "" ||
    typed.lot !== (order.output_lot_name ?? "") ||
    typed.day !== todayIso() ||
    typed.acknowledged !== "" ||
    typed.bestBefore !== keepsUntil(order.shelf_life_days, typed.day) ||
    typed.usedTyped
  );
}

/** "Smoked ham · B-0412": the product and the batch a closing names. */
function runHeading(order: ProductionOrder): string {
  return [order.output_template_name, order.output_lot_name]
    .filter(Boolean)
    .join(" · ");
}

/** The loss a closing comes to, where both sides can be weighed. */
function ClosingLossNote({
  order,
  used,
  made,
}: {
  order: ProductionOrder;
  used: Record<string, number>;
  made: number;
}) {
  const { t } = useTranslation("maker");
  const loss = closingLoss(order, used, made);
  if (!loss) return null;
  return (
    <p
      className="rounded-lg border border-border bg-surface-raised p-3 text-sm text-on"
      data-testid="maker-finish-loss"
    >
      {lossSentence(t, loss, order.expected_loss_pct)}
    </p>
  );
}

/**
 * A closing that would file what is left into a held batch: the hold, what
 * it means for the output, and the tick that accepts it.
 */
function HeldBatchConfirm({
  batch,
  checked,
  onChange,
}: {
  batch: RunBatch;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useTranslation("maker");
  return (
    <div
      role="alert"
      className="shrink-0 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-on-warning space-y-2"
      data-testid="maker-finish-held-batch"
    >
      <HoldNote batch={batch} />
      <p>{t("progress.finishHeldBatch")}</p>
      <Checkbox
        label={t("progress.finishHeldConfirm")}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        data-testid="maker-finish-held-confirm"
      />
    </div>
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
  const { gain, percent } = lossFigure(loss.percent);
  const values = {
    in: weight(t, loss.inG),
    out: weight(t, loss.outG),
    percent,
  };
  if (expected == null) {
    return gain
      ? t("progress.gainSentence", values)
      : t("progress.lossSentence", values);
  }
  const withExpected = {
    in: values.in,
    out: values.out,
    percent,
    expected: lossFigure(expected).percent,
  };
  return gain
    ? t("progress.gainSentenceExpected", withExpected)
    : t("progress.lossSentenceExpected", withExpected);
}
