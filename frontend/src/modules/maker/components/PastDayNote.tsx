import { useTranslation } from "react-i18next";
import { todayIso } from "@/utils/formatters";

/**
 * Shown once a run's day is already past: the stock and value statements count
 * its movements on the day they are recorded, not on the named day.
 */
export function PastDayNote({ day }: { day: string }) {
  const { t } = useTranslation("maker");
  if (!day || day >= todayIso()) return null;
  return (
    <p className="text-xs text-on-muted" data-testid="maker-past-day-note">
      {t("progress.pastDayNote")}
    </p>
  );
}
