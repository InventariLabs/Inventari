import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DateInput } from "@/components/ui/DateInput";
import { PastDayNote } from "@/modules/maker/components/PastDayNote";
import { Checkbox } from "@/module-sdk";
import { Input } from "@/components/ui/Input";
import { unitLabel } from "@/lib/i18nHelpers";
import { sentenceQuantity } from "@/modules/maker/lib/quantityText";
import { todayIso } from "@/utils/formatters";
import { BestBeforeField } from "@/modules/maker/components/BestBeforeField";
import { HoldNote } from "@/modules/maker/components/HoldNote";
import { RunBatchField } from "@/modules/maker/components/RunBatchField";
import {
  runOverproductionBasis,
  useOverproductionGuard,
} from "@/modules/maker/components/OverproductionGuard";
import { heldBatchNamed } from "@/modules/maker/lib/runBatches";
import { EmptyBomNotice } from "@/modules/maker/components/EmptyBomNotice";
import { IngredientBatchPicker } from "@/modules/maker/components/IngredientBatchPicker";
import {
  UsedConfirmation,
  UsedIngredientsFields,
} from "@/modules/maker/components/UsedIngredientsFields";
import type { useCompleteRun } from "@/modules/maker/hooks/useCompleteRun";
import type { ProductionOrder } from "@/modules/maker/types/maker";

interface CompleteRunDialogProps {
  order: ProductionOrder;
  run: ReturnType<typeof useCompleteRun>;
  bomIsEmpty: boolean;
}

/**
 * Closing a draft. The quantity is asked, never taken from the plan: what came
 * out is weighed or counted. The other fields start from a proposal: the day is
 * today, whatever day was planned; the batch the planned one; the best-before
 * that day plus the product's shelf life; each ingredient what the run takes,
 * from the batches it draws by default.
 */
export function CompleteRunDialog({
  order,
  run,
  bomIsEmpty,
}: CompleteRunDialogProps) {
  const { t } = useTranslation("maker");
  const anyShort = run.batches.short.size > 0;
  const overproduction = useOverproductionGuard(
    runOverproductionBasis(order, run.used),
    run.actualQty,
  );
  const planned = sentenceQuantity(
    t,
    order.planned_qty,
    order.output_uom_symbol,
  );
  // An empty field keeps the planned batch, so the hold is read for that name.
  const effectiveLot =
    run.lotName.trim() || (order.output_lot_name ?? "").trim();
  const heldBatch = heldBatchNamed(order, effectiveLot);
  const qtyEmpty = run.actualQtyText.trim() === "";
  const qtyAboveZero = Number(run.actualQty) > 0;
  const [acknowledged, setAcknowledged] = useState("");
  // A cancelled or refused attempt leaves no tick behind for the next one.
  useEffect(() => {
    if (!run.showConfirm) setAcknowledged("");
  }, [run.showConfirm]);
  return (
    <ConfirmDialog
      open={run.showConfirm}
      title={t("detail.completeConfirm.title", {
        defaultValue: "Finish this batch?",
      })}
      message={t("detail.completeConfirm.description", {
        defaultValue:
          "This uses the listed ingredients and adds what was made to stock. While nothing it made has been used, Undo finish takes it back.",
      })}
      confirmLabel={t("detail.complete", { defaultValue: "Finish batch" })}
      cancelLabel={t("create.cancel", { defaultValue: "Cancel" })}
      confirmDisabled={
        !qtyAboveZero ||
        bomIsEmpty ||
        anyShort ||
        overproduction.blocked ||
        run.used.invalid ||
        run.used.blocked ||
        (heldBatch !== null && acknowledged !== effectiveLot)
      }
      missing={qtyEmpty ? [t("detail.completeConfirm.actualQtyLabel")] : []}
      errorFallback={t("detail.completeFailed")}
      onConfirm={run.complete}
      onCancel={() => {
        run.setShowConfirm(false);
        run.setActualQty("");
      }}
      variant="default"
    >
      {bomIsEmpty && (
        <EmptyBomNotice recipeId={order.recipe_id} className="mt-2" />
      )}
      {/* The run's fields scroll between the title and the buttons. A wide
          dialog's title and buttons keep their height, so a tall screen there
          gives the fields the rest; a narrow one's text runs longer. What the
          confirm button waits for stays beside it, or it would be out of view. */}
      <div className="flex max-h-[55dvh] flex-col gap-4 py-2 sm:max-h-[max(55dvh,calc(100dvh-20rem))]">
        <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
          <div className="space-y-2">
            <Input
              label={t("detail.completeConfirm.actualQtyLabel")}
              aria-required
              suffix={unitLabel(t, order.output_uom_symbol) || undefined}
              inputMode="decimal"
              // A note, not an error: "0" is also how "0.5" starts.
              description={
                qtyEmpty || qtyAboveZero
                  ? undefined
                  : t("detail.completeConfirm.actualQtyPositive")
              }
              value={run.actualQtyText}
              onChange={(e) => run.setActualQty(e.target.value)}
              data-testid="maker-complete-actual-qty-input"
            />
            <p className="text-xs text-on-muted">
              {order.from_ingredients
                ? t("fromIngredients.completeHint", { planned })
                : t("detail.completeConfirm.actualQtyHint", { planned })}
            </p>
            {overproduction.notice}
          </div>
          {/* Second, so what leaves stock is seen before the fields that
              already have their value. */}
          <UsedIngredientsFields used={run.used} confirmationElsewhere />
          <DateInput
            label={t("detail.completeConfirm.madeOnLabel")}
            value={run.madeOn}
            max={todayIso()}
            onChange={run.setMadeOn}
            id="maker-complete-made-on"
          />
          <PastDayNote day={run.madeOn} />
          <RunBatchField
            id="maker-complete-batch"
            value={run.lotName}
            onChange={run.setLotName}
            day={run.madeOn}
            named={Boolean(order.output_lot_name)}
          />
          <BestBeforeField
            id="maker-complete-best-before"
            value={run.bestBefore}
            onChange={run.setBestBefore}
            min={run.madeOn || undefined}
            shelfLifeDays={order.shelf_life_days}
          />
          <IngredientBatchPicker choice={run.batches} />
        </div>
        {heldBatch && (
          <div
            role="alert"
            className="shrink-0 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-on-warning space-y-2"
            data-testid="maker-complete-held-batch"
          >
            <HoldNote batch={heldBatch} />
            <p>{t("detail.completeConfirm.heldBatch")}</p>
            <Checkbox
              label={t("detail.completeConfirm.heldConfirm")}
              checked={acknowledged === effectiveLot}
              onChange={(e) =>
                setAcknowledged(e.target.checked ? effectiveLot : "")
              }
              data-testid="maker-complete-held-confirm"
            />
          </div>
        )}
        <UsedConfirmation used={run.used} />
      </div>
    </ConfirmDialog>
  );
}
