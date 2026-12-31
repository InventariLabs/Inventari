import { useMemo, useState, type Ref } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { PastDayNote } from "@/modules/maker/components/PastDayNote";
import { Input } from "@/components/ui/Input";
import { unitLabel } from "@/lib/i18nHelpers";
import { extractApiError } from "@/lib/errors";
import {
  ActionBar,
  Checkbox,
  keepsUntil,
  MissingFieldsNote,
  useFormGuard,
} from "@/module-sdk";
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
import { StepCard, StepItem } from "@/modules/maker/components/StepLine";
import { WeightLeavesOut } from "@/modules/maker/components/WeightLeavesOut";
import { lossFigure } from "@/modules/maker/lib/lossFigure";
import { sentenceQuantity } from "@/modules/maker/lib/quantityText";
import { weight } from "@/modules/maker/lib/weight";
import type { ProductionOrder, RunBatch } from "@/modules/maker/types/maker";

/**
 * The quantity a finish states: what was typed, else what the portions add up
 * to. Empty with neither.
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
 * What is typed into the last step and what follows from it. The state lives
 * with the step, open or shut, so shutting it loses nothing.
 */
function useFinishForm(order: ProductionOrder) {
  const { t } = useTranslation("maker");
  const finish = useFinishProduction();
  const [refusal, setRefusal] = useState<string | null>(null);
  // The field keeps what was typed, decimal comma and all; everything else
  // reads it as the API writes a number.
  const [qtyText, setQty] = useState("");
  const qty = typedDecimal(qtyText);
  const [day, setDay] = useState(todayIso());
  const [typedLot, setLot] = useState<string | null>(null);
  const lot = typedLot ?? order.output_lot_name ?? "";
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
  // What was typed, else the portions' sum, else, for a run with none, the
  // plan. Only the quantity beyond the portions comes out now.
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
  // An empty field with no portions judges nothing: a run from ingredients has
  // an estimate rather than a planned output.
  const overproduction = useOverproductionGuard(
    runOverproductionBasis(order, used),
    statedClosingQty(qty, portionsMade, portions.length),
  );
  // An empty field keeps the planned batch. Finishing into a batch on hold puts
  // what is left under the same hold.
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
  useFormGuard(holdsWork && !finish.isPending, t("create.guardName"));

  // With nothing on the shelf yet, the figure is held against the plan; a run
  // from ingredients has an estimate instead.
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

  const blocked =
    qtyFault !== null ||
    overproduction.blocked ||
    used.invalid ||
    used.blocked ||
    (heldBatch !== null && acknowledged !== effectiveLot);

  // A refusal stays beside the button, with the fields as typed.
  async function confirm() {
    setRefusal(null);
    try {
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
    } catch (err) {
      setRefusal(extractApiError(err, t("progress.finishFailed")));
      return;
    }
    toast.success(t("progress.finishSuccess"));
  }

  return {
    order,
    qtyText,
    setQty,
    qty,
    day,
    setDay,
    lot,
    setLot,
    acknowledged,
    setAcknowledged,
    bestBefore,
    portions,
    portionsMade,
    qtyFault,
    qtyHint,
    used,
    made,
    overproduction,
    effectiveLot,
    heldBatch,
    planned,
    blocked,
    refusal,
    confirm,
    saving: finish.isPending,
  };
}

type FinishForm = ReturnType<typeof useFinishForm>;

/**
 * The last step of a run in progress: weighing, measuring or counting what came
 * out. The quantity is what the whole run made, the portions already on the
 * shelf included; the ingredients start at what the start took. What is still
 * to come out is put on the shelf now, an ingredient used beyond the start is
 * taken and one used less goes back.
 *
 * The quantity is asked, never taken from the plan. Only a run with portions
 * may leave it empty: it then made what they add up to. Corrections of what
 * each ingredient used are folded away, since most batches use what the start
 * took.
 */
export function FinishRunStep({
  order,
  title,
  number,
  open,
  onOpen,
  onClose,
  anchorRef,
}: {
  order: ProductionOrder;
  /** "Weigh the result", "Count the result". */
  title: string;
  number: number;
  /** Whether it is the step being worked on. */
  open: boolean;
  /** Without it the step only states what is expected. */
  onOpen?: () => void;
  /** Back to the step still due, where one is. */
  onClose?: () => void;
  anchorRef?: Ref<HTMLElement>;
}) {
  const form = useFinishForm(order);
  if (!open) {
    return (
      <StepAhead
        title={title}
        number={number}
        planned={form.planned}
        onOpen={onOpen}
      />
    );
  }
  return (
    <StepItem state="current" number={number} data-testid="maker-finish-step">
      <StepCard
        title={title}
        anchorRef={anchorRef}
        data-testid="maker-finish-card"
        footer={<FinishFooter form={form} onClose={onClose} />}
      >
        <FinishFields form={form} />
      </StepCard>
    </StepItem>
  );
}

/** The last step while an earlier one is being worked on. */
function StepAhead({
  title,
  number,
  planned,
  onOpen,
}: {
  title: string;
  number: number;
  planned: string;
  onOpen?: () => void;
}) {
  const { t } = useTranslation("maker");
  return (
    <StepItem state="ahead" number={number} data-testid="maker-finish-step">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">{title}</p>
          <p className="text-xs text-on-secondary tabular-nums">
            {t("making.expected", { quantity: planned })}
          </p>
        </div>
        {onOpen && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onOpen}
            aria-label={t("making.openStep", { step: title })}
            data-testid="maker-finish-open"
          >
            <CheckCircle2 size={16} />
          </Button>
        )}
      </div>
    </StepItem>
  );
}

/** What has to be accepted or answered, and the button that closes the run. */
function FinishFooter({
  form,
  onClose,
}: {
  form: FinishForm;
  onClose?: () => void;
}) {
  const { t } = useTranslation("maker");
  const { heldBatch, effectiveLot, qtyFault, refusal } = form;
  return (
    <div className="w-full space-y-3">
      {heldBatch && (
        <HeldBatchConfirm
          batch={heldBatch}
          checked={form.acknowledged === effectiveLot}
          onChange={(checked) =>
            form.setAcknowledged(checked ? effectiveLot : "")
          }
        />
      )}
      <UsedConfirmation used={form.used} />
      {refusal && (
        <p className="text-sm text-on-danger" role="alert">
          {refusal}
        </p>
      )}
      <MissingFieldsNote
        id="maker-finish-missing"
        fields={qtyFault === "missing" ? [t("progress.finishQty")] : []}
      />
      <div className="flex flex-wrap items-center justify-end gap-3">
        {onClose && (
          <Button
            variant="link"
            size="sm"
            onClick={onClose}
            data-testid="maker-finish-close"
          >
            {t("making.notYet")}
          </Button>
        )}
        <ActionBar
          inline
          next={{
            label: t("progress.finish"),
            onClick: () => void form.confirm(),
            disabled: form.blocked || form.saving,
            isLoading: form.saving,
            testId: "maker-finish-submit",
            describedBy:
              qtyFault === "missing" ? "maker-finish-missing" : undefined,
          }}
        />
      </div>
    </div>
  );
}

/** How much came out, when, and what each ingredient really used. */
function FinishFields({ form }: { form: FinishForm }) {
  const { t } = useTranslation("maker");
  const { order, day, used, bestBefore } = form;
  return (
    <>
      <Input
        label={t("progress.finishQty")}
        aria-required={form.portions.length === 0}
        // A note, not an error: "0" is also how "0.5" starts.
        description={
          form.qtyFault === "refused"
            ? t("detail.completeConfirm.actualQtyPositive")
            : undefined
        }
        suffix={unitLabel(t, order.output_uom_symbol) || undefined}
        inputMode="decimal"
        value={form.qtyText}
        onChange={(e) => form.setQty(e.target.value)}
        // The suffix names the unit; the figure stands alone beside it.
        placeholder={
          form.portions.length > 0
            ? formatQuantityValue(String(form.portionsMade))
            : undefined
        }
        data-testid="maker-finish-actual-qty-input"
      />
      <p className="text-xs text-on-muted">{form.qtyHint}</p>
      <ClosingLossNote order={order} used={used.amounts} made={form.made} />
      {form.overproduction.notice}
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
            onChange={form.setDay}
          />
          <PastDayNote day={day} />
        </div>
        <RunBatchField
          id="maker-finish-batch"
          value={form.lot}
          onChange={form.setLot}
          day={day}
          named={Boolean(order.output_lot_name)}
        />
      </div>
      {used.rows.length > 0 && (
        <Disclosure
          title={t("progress.usedFold")}
          data-testid="maker-finish-used-fold"
        >
          <UsedIngredientsFields used={used} finishing confirmationElsewhere />
        </Disclosure>
      )}
    </>
  );
}

/**
 * Whether the step holds typed work that a navigation from the command palette
 * would throw away.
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
    <div
      className="space-y-1 rounded-lg border border-border bg-surface-raised p-3 text-sm text-on"
      data-testid="maker-finish-loss"
    >
      <p>{lossSentence(t, loss, order.expected_loss_pct)}</p>
      <WeightLeavesOut order={order} />
    </div>
  );
}

/**
 * A closing that files what is left into a held batch: what the hold means for
 * the output, and the tick that accepts it.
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
