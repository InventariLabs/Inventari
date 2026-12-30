import { useTranslation } from "react-i18next";
import { Minus, Plus } from "lucide-react";

import { Button } from "@/module-public-sdk";

/** How many of one thing: a number between two buttons. */
export function Stepper({
  name,
  value,
  min,
  max,
  onChange,
}: {
  name: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const { t } = useTranslation("rentals");
  return (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={t("catalogue.fewer", { name })}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Minus className="h-4 w-4" />
      </Button>
      <span
        aria-live="polite"
        className="min-w-8 text-center font-semibold tabular-nums"
      >
        {value}
      </span>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={t("catalogue.more", { name })}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        <Plus className="h-4 w-4" />
      </Button>
    </div>
  );
}
