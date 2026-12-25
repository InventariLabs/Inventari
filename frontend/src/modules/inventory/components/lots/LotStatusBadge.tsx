import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";

/** Held, quarantined and recalled all mean "do not ship it" — say which. */
const STATUS = {
  active: { tone: "success", name: "lot.status.active" },
  quarantined: { tone: "warning", name: "lot.status.quarantined" },
  held: { tone: "warning", name: "lot.status.held" },
  expired: { tone: "danger", name: "lot.status.expired" },
  recalled: { tone: "danger", name: "lot.status.recalled" },
} as const;

const isKnown = (status: string): status is keyof typeof STATUS =>
  Object.hasOwn(STATUS, status);

/** The state a batch is in. */
export function LotStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation("inventory");
  if (!isKnown(status)) return <Badge variant="secondary">{status}</Badge>;
  const { tone, name } = STATUS[status];
  return <Badge variant={tone}>{t(name)}</Badge>;
}
