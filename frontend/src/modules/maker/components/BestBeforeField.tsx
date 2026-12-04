import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { useIsHomeProfile } from "@/modules/maker/hooks/useIsHomeProfile";
import { keepsUntil } from "@/module-sdk";
import { todayIso } from "@/utils/formatters";

/** The keeping times a shortcut offers, in days, beside the product's own. */
const DAY_SHORTCUTS = [3, 7, 14, 30];

interface BestBeforeFieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** The day the goods are made: no batch keeps for less than nothing. */
  min?: string;
  shelfLifeDays?: number | null;
}

/**
 * The best-before of a batch a run puts on the shelf, with the line that says
 * where the proposed date came from. One field for every door of a run — the
 * dialog that completes it, a portion, the finish. A sausage keeps for days,
 * not months, so the shortcuts count days from the day the goods are made,
 * the product's own keeping time among them.
 */
export function BestBeforeField({
  id,
  value,
  onChange,
  min,
  shelfLifeDays,
}: BestBeforeFieldProps) {
  const { t } = useTranslation("maker");
  const home = useIsHomeProfile();
  const from = min || todayIso();
  const shortcuts = [
    ...new Set([...(shelfLifeDays ? [shelfLifeDays] : []), ...DAY_SHORTCUTS]),
  ].sort((a, b) => a - b);
  return (
    <div className="space-y-1">
      <DateInput
        id={id}
        label={t("batches.bestBeforeLabel")}
        value={value}
        onChange={onChange}
        min={min}
        presets={["plus6Months", "plus1Year"]}
      />
      <div
        className="flex flex-wrap gap-1.5"
        role="group"
        aria-label={t("batches.bestBeforeShortcuts")}
      >
        {shortcuts.map((days) => {
          const day = keepsUntil(days, from);
          return (
            <Button
              key={days}
              type="button"
              variant={day === value ? "secondary" : "outline"}
              size="sm"
              aria-pressed={day === value}
              onClick={() => onChange(day)}
              data-testid={`${id}-days-${days}`}
            >
              {t("batches.keepsDays", { count: days })}
            </Button>
          );
        })}
      </div>
      <p className="text-xs text-on-muted">
        {shelfLifeDays
          ? t("batches.bestBeforeFromShelfLife", { count: shelfLifeDays })
          : t(
              home
                ? "batches.bestBeforeNoShelfLifeHome"
                : "batches.bestBeforeNoShelfLife",
            )}
      </p>
    </div>
  );
}
