import { useTranslation } from "react-i18next";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import { Button } from "@/components/ui/Button";

interface DateInputNavProps {
  monthLabel: string;
  /** Step the focused month by ±1. */
  onStep: (months: number) => void;
  /** Step the focused year by ±1. */
  onStepYear: (years: number) => void;
}

/**
 * Month and year steps for the `DateInput` panel; with months alone a date three
 * years out takes 36 clicks.
 */
export function DateInputNav({
  monthLabel,
  onStep,
  onStepYear,
}: DateInputNavProps) {
  const { t } = useTranslation(["common"]);

  return (
    <div className="flex items-center justify-between gap-1">
      <div className="flex items-center">
        <Button
          type="button"
          variant="ghost"
          size="iconSm"
          onClick={() => onStepYear(-1)}
          aria-label={t("common:datePicker.previousYear")}
        >
          <ChevronsLeft size={16} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="iconSm"
          onClick={() => onStep(-1)}
          aria-label={t("common:datePicker.previousMonth")}
        >
          <ChevronLeft size={16} />
        </Button>
      </div>
      <span className="text-sm font-semibold text-on" aria-live="polite">
        {monthLabel}
      </span>
      <div className="flex items-center">
        <Button
          type="button"
          variant="ghost"
          size="iconSm"
          onClick={() => onStep(1)}
          aria-label={t("common:datePicker.nextMonth")}
        >
          <ChevronRight size={16} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="iconSm"
          onClick={() => onStepYear(1)}
          aria-label={t("common:datePicker.nextYear")}
        >
          <ChevronsRight size={16} />
        </Button>
      </div>
    </div>
  );
}
