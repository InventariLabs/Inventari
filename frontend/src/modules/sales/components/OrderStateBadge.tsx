import { useTranslation } from "react-i18next";

import { Badge } from "@/module-sdk";

type Variant =
  "info" | "success" | "secondary" | "outline" | "danger" | "warning";

const VARIANTS: Record<string, Variant> = {
  offer: "outline",
  expired: "danger",
  awaiting: "warning",
  confirmed: "info",
  partly_shipped: "info",
  shipped: "success",
  closed_remainder: "secondary",
  cancelled: "outline",
};

const STATES = [
  "offer",
  "expired",
  "awaiting",
  "confirmed",
  "partly_shipped",
  "shipped",
  "closed_remainder",
  "cancelled",
] as const;

/** An order's state as the lines and the WZs say it; "late" wins over the rest. */
export function OrderStateBadge({
  state,
  late,
}: {
  state: string;
  late?: boolean;
}) {
  const { t } = useTranslation("sales");
  if (late) return <Badge variant="danger">{t("state.late")}</Badge>;
  const known = (STATES as readonly string[]).includes(state);
  return (
    <Badge variant={VARIANTS[state] ?? "outline"}>
      {known ? t(`state.${state}` as const) : state}
    </Badge>
  );
}

const PAYMENT_STATES = ["unpaid", "advance", "partly_paid", "paid"] as const;

export function PaymentStateBadge({ state }: { state: string }) {
  const { t } = useTranslation("sales");
  const known = (PAYMENT_STATES as readonly string[]).includes(state);
  return (
    <Badge
      variant={
        state === "paid" ? "success" : state === "unpaid" ? "outline" : "info"
      }
    >
      {known ? t(`payment.${state}` as const) : state}
    </Badge>
  );
}
