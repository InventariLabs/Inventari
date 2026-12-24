import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { CalendarClock } from "lucide-react";
import { DateInput } from "@/components/ui/DateInput";
import { FormSheetFooter } from "@/module-sdk";
import { Input } from "@/components/ui/Input";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import { DiscardDraftDialog, useDiscardGuard } from "@/module-sdk";
import type { InspectionPlan } from "@/modules/equipment/api/equipment_inspections";
import { useSaveInspectionPlan } from "@/modules/equipment/hooks/useInspections";
import { PlanTargetField, type PlanTarget } from "./PlanTargetField";

interface PlanForm {
  name: string;
  target: PlanTarget;
  months: string;
  firstDue: string;
  reminder: string;
  performer: string;
}

/** The form as it opens: the plan's own fields, or a new one's. */
function initialForm(
  plan: InspectionPlan | undefined,
  asset: PlanTarget["item"] | undefined,
): PlanForm {
  if (plan) {
    return {
      name: plan.name,
      target: {
        kind: plan.item_id ? "item" : "category",
        categoryId: plan.category_id ?? "",
        item: plan.item_id
          ? { id: plan.item_id, name: plan.item_name ?? "" }
          : null,
      },
      months: String(plan.interval_months),
      firstDue: plan.first_due_date,
      reminder: String(plan.reminder_days),
      performer: plan.usual_performer ?? "",
    };
  }
  return {
    name: "",
    target: {
      kind: asset ? "item" : "category",
      categoryId: "",
      item: asset ?? null,
    },
    months: "12",
    firstDue: "",
    reminder: "30",
    performer: "",
  };
}

const wholeNumber = (value: string, min: number, max: number) =>
  /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;

/** What the form still lacks, by field. */
function gaps(form: PlanForm) {
  return {
    name: !form.name.trim(),
    target:
      form.target.kind === "category"
        ? !form.target.categoryId
        : !form.target.item,
    months: !wholeNumber(form.months, 1, 1200),
    firstDue: !form.firstDue,
    reminder: !wholeNumber(form.reminder, 0, 3650),
  };
}

/** Adds a plan, or edits the one given. */
export function InspectionPlanSheet({
  plan,
  asset,
  onClose,
}: {
  plan?: InspectionPlan;
  /** The asset a new plan is added from. */
  asset?: { id: string; name: string };
  onClose: () => void;
}) {
  const { t } = useTranslation(["equipment", "common"]);
  const [opened] = useState(() => initialForm(plan, asset));
  const [form, setForm] = useState(opened);
  const [asked, setAsked] = useState(false);
  const save = useSaveInspectionPlan(plan?.id);
  const heading = t(plan ? "inspections.edit_plan" : "inspections.new_plan");
  const discard = useDiscardGuard(
    JSON.stringify(form) !== JSON.stringify(opened),
    onClose,
    heading,
  );
  const set = (change: Partial<PlanForm>) =>
    setForm((current) => ({ ...current, ...change }));
  const missing = gaps(form);

  const submit = () => {
    setAsked(true);
    if (Object.values(missing).some(Boolean) || save.isPending) return;
    const { kind, categoryId, item } = form.target;
    save.mutate(
      {
        name: form.name.trim(),
        category_id: kind === "category" ? categoryId : null,
        item_id: kind === "item" ? (item?.id ?? null) : null,
        interval_months: Number(form.months),
        first_due_date: form.firstDue,
        reminder_days: Number(form.reminder),
        usual_performer: form.performer.trim() || null,
      },
      {
        onSuccess: () => {
          toast.success(t("inspections.plan_saved"));
          onClose();
        },
      },
    );
  };

  return (
    <Sheet
      open
      onClose={discard.requestClose}
      maxWidth="lg"
      fullBleedOnMobile
      aria-label={heading}
    >
      <SheetHeader
        title={
          <span className="flex items-center gap-2">
            <CalendarClock size={18} className="text-primary-600" />
            {heading}
          </span>
        }
        onClose={discard.requestClose}
      />
      <SheetBody className="space-y-4 px-5 py-4">
        <Input
          label={t("inspections.plan_name")}
          required
          value={form.name}
          onChange={(e) => set({ name: e.target.value })}
          placeholder={t("inspections.plan_name_placeholder")}
          maxLength={255}
          error={
            asked && missing.name ? t("inspections.name_required") : undefined
          }
        />
        <PlanTargetField
          value={form.target}
          onChange={(target) => set({ target })}
          asked={asked}
        />
        <div className="field-row grid grid-cols-2 gap-3">
          <Input
            label={t("inspections.every")}
            required
            type="number"
            min="1"
            step="1"
            value={form.months}
            onChange={(e) => set({ months: e.target.value })}
            className="pr-14"
            rightIcon={
              <span className="text-xs text-on-muted">
                {t("inspections.months_unit")}
              </span>
            }
            error={
              asked && missing.months
                ? t("inspections.months_invalid")
                : undefined
            }
          />
          <DateInput
            label={t("inspections.first_due")}
            required
            value={form.firstDue}
            onChange={(firstDue) => set({ firstDue })}
            error={
              asked && missing.firstDue
                ? t("inspections.first_due_required")
                : undefined
            }
          />
          <Input
            label={t("inspections.remind")}
            type="number"
            min="0"
            step="1"
            value={form.reminder}
            onChange={(e) => set({ reminder: e.target.value })}
            // Room for the unit, which is a phrase.
            className="pr-24"
            rightIcon={
              <span className="text-xs text-on-muted">
                {t("inspections.days_before_unit")}
              </span>
            }
            error={
              asked && missing.reminder
                ? t("inspections.reminder_invalid")
                : undefined
            }
          />
          <Input
            label={t("inspections.usual_performer")}
            value={form.performer}
            onChange={(e) => set({ performer: e.target.value })}
            maxLength={255}
          />
        </div>
      </SheetBody>
      <FormSheetFooter
        isPending={save.isPending}
        lineCount={0}
        cancelText={t("common:actions.cancel")}
        submitText={t(plan ? "common:actions.save" : "inspections.add_plan")}
        onCancel={discard.requestClose}
        onSubmit={submit}
      />
      <DiscardDraftDialog {...discard.dialogProps} />
    </Sheet>
  );
}
