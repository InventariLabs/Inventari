import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";

/** Held, quarantined and recalled all mean "do not ship it" — say which. */
const STATUS_TONE: Record<string, "success" | "warning" | "danger"> = {
  active: "success",
  quarantined: "warning",
  held: "warning",
  expired: "danger",
  recalled: "danger",
};

/** The state a batch is in. */
export function LotStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation("inventory");
  return (
    <Badge variant={STATUS_TONE[status] ?? "secondary"}>
      {t(`lot.status.${status}`, { defaultValue: status })}
    </Badge>
  );
}
