import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";

/** The list's "within 30 days", the same span the server's chip counts. */
const SOON_DAYS = 30;

/**
 * What is urgent about a term: a failed inspection, a date that has passed or
 * one that is close. A term further off says nothing.
 */
export function DueBadge({
  failed,
  daysLeft,
  brief = false,
}: {
  failed: boolean;
  daysLeft: number;
  /** For a plan's nearest term: "Overdue" without the number of days. */
  brief?: boolean;
}) {
  const { t } = useTranslation("equipment");
  if (failed) {
    return <Badge variant="danger">{t("inspections.failed")}</Badge>;
  }
  if (daysLeft < 0) {
    return (
      <Badge variant="danger">
        {brief
          ? t("inspections.overdue")
          : t("inspections.days_overdue", { count: -daysLeft })}
      </Badge>
    );
  }
  if (daysLeft > SOON_DAYS) return null;
  return (
    <Badge variant="warning">
      {daysLeft === 0
        ? t("inspections.due_today")
        : t("inspections.due_in", { count: daysLeft })}
    </Badge>
  );
}
