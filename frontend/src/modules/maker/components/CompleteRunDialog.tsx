import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DateInput } from "@/components/ui/DateInput";
import { PastDayNote } from "@/modules/maker/components/PastDayNote";
import { Input } from "@/components/ui/Input";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { QUANTITY_STEP } from "@/module-sdk";
import { todayIso } from "@/utils/formatters";
import { BestBeforeField } from "@/modules/maker/components/BestBeforeField";
import { RunBatchField } from "@/modules/maker/components/RunBatchField";
import {
  runOverproductionBasis,
  useOverproductionGuard,
} from "@/modules/maker/components/OverproductionGuard";
import { EmptyBomNotice } from "@/modules/maker/components/EmptyBomNotice";
import { IngredientBatchPicker } from "@/modules/maker/components/IngredientBatchPicker";
import { UsedIngredientsFields } from "@/modules/maker/components/UsedIngredientsFields";
import type { useCompleteRun } from "@/modules/maker/hooks/useCompleteRun";
import type { ProductionOrder } from "@/modules/maker/types/maker";

interface CompleteRunDialogProps {
  order: ProductionOrder;
  run: ReturnType<typeof useCompleteRun>;
  bomIsEmpty: boolean;
}

/**
 * Closing a draft: how much came out, the day it was made, the batch it goes
 * into, until when it keeps, what each ingredient really used and which batch
 * it is taken from. The quantity is asked, never taken from the plan: what
 * came out is weighed or counted. The day opens on today, whatever day the
 * run was planned for; the batch on the one the run was planned with; the
 * best-before on that day plus the product's shelf life; each ingredient on
 * what the run takes; the batches on the draw the run makes by default.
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
  const planned = formatQuantityLocalized(
    t,
    order.planned_qty,
    order.output_uom_symbol,
  );
  return (
    <ConfirmDialog
      open={run.showConfirm}
      title={t("detail.completeConfirm.title", {
        defaultValue: "Complete production run?",
      })}
      message={t("detail.completeConfirm.description", {
        defaultValue:
          "This consumes the listed ingredients and produces the output. This action cannot be undone.",
      })}
      confirmLabel={t("detail.complete", { defaultValue: "Complete run" })}
      cancelLabel={t("create.cancel", { defaultValue: "Cancel" })}
      confirmDisabled={
        !(Number(run.actualQty) > 0) ||
        bomIsEmpty ||
        anyShort ||
        overproduction.blocked ||
        run.used.invalid ||
        run.used.blocked
      }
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
      {/* The dialog keeps its title and its buttons in view; a run with
          many ingredients kept in batches scrolls between them. */}
      <div className="space-y-4 py-2 max-h-[55vh] overflow-y-auto pr-1">
        <div className="space-y-2">
          <Input
            label={t("detail.completeConfirm.actualQtyLabel")}
            suffix={unitLabel(t, order.output_uom_symbol) || undefined}
            type="number"
            step={QUANTITY_STEP}
            min="0"
            value={run.actualQty}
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
        <UsedIngredientsFields used={run.used} />
        <IngredientBatchPicker choice={run.batches} />
      </div>
    </ConfirmDialog>
  );
}
