import { format } from "date-fns";
import type { TFunction } from "i18next";
import { Button } from "@/components/ui/Button";

import { DateInput } from "@/components/ui/DateInput";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetTitle,
} from "@/components/ui/Sheet";
import { formatDate } from "@/utils/formatters";

interface CopyPlanModalProps {
  copyStart: string;
  copyEnd: string;
  /** The plan the meals come from, named so the copy says what it repeats. */
  planName: string;
  sourceStart: string;
  sourceEnd: string;
  isPending: boolean;
  onStartChange: (value: string) => void;
  onEndChange: (value: string) => void;
  onConfirm: () => void;
  onClose: () => void;
  t: TFunction;
}

/** Asks for the target date range when copying a meal plan to another week. */
export function CopyPlanModal({
  copyStart,
  copyEnd,
  planName,
  sourceStart,
  sourceEnd,
  isPending,
  onStartChange,
  onEndChange,
  onConfirm,
  onClose,
  t,
}: CopyPlanModalProps) {
  // Copying onto the source plan's own days is allowed, but the reader is told
  // before the press rather than finding two plans with the same days
  // afterwards.
  const overlaps =
    !!copyStart &&
    !!copyEnd &&
    !!sourceStart &&
    !!sourceEnd &&
    copyStart <= sourceEnd &&
    copyEnd >= sourceStart;
  // Both dates are required, so a field refusing typed text hands on none.
  const startError = copyStart ? undefined : t("common:datePicker.required");
  let endError: string | undefined;
  if (!copyEnd) {
    endError = t("common:datePicker.required");
  } else if (copyStart && copyEnd < copyStart) {
    endError = t("common:datePicker.tooEarly", {
      date: formatDate(copyStart),
    });
  }

  return (
    <Sheet
      open
      onClose={onClose}
      zIndex="confirm"
      maxWidth="md"
      aria-label={t("recipes:meal_planner.copy_to_title")}
    >
      <SheetBody className="p-5">
        <SheetTitle className="text-sm mb-1">
          {t("recipes:meal_planner.copy_to_title")}
        </SheetTitle>
        <p className="mb-4 text-xs text-on-muted">
          {t("recipes:meal_planner.copy_source", { name: planName })}{" "}
          {t("recipes:meal_planner.copy_note")}
        </p>
        {overlaps && (
          <p
            role="status"
            data-testid="copy-plan-overlap"
            className="mb-4 rounded-lg bg-amber-100 px-3 py-2 text-xs text-on-warning"
          >
            {t("recipes:meal_planner.copy_overlap")}
          </p>
        )}
        <div className="flex flex-col gap-3">
          <DateInput
            label={t("recipes:meal_planner.start_date")}
            value={copyStart}
            onChange={(e) => onStartChange(e)}
            min={format(new Date(), "yyyy-MM-dd")}
            required
            error={startError}
          />
          <DateInput
            label={t("recipes:meal_planner.end_date")}
            value={copyEnd}
            onChange={(e) => onEndChange(e)}
            min={copyStart || undefined}
            required
            error={endError}
          />
        </div>
        <SheetActions className="mt-3.5 md:mt-5">
          <Button variant="outline" onClick={onClose}>
            {t("common:form.cancel")}
          </Button>
          <Button
            onClick={onConfirm}
            disabled={isPending || !!startError || !!endError}
          >
            {t("recipes:meal_planner.copy_confirm")}
          </Button>
        </SheetActions>
      </SheetBody>
    </Sheet>
  );
}
