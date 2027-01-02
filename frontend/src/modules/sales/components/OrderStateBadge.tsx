import { useTranslation } from "react-i18next";

import { Badge } from "@/module-sdk";

import { isPickup } from "../lib/fulfillments";
import { PAYMENT_METHOD_KEYS } from "../lib/payments";

type Variant =
  "info" | "success" | "secondary" | "outline" | "danger" | "warning";

const VARIANTS: Record<string, Variant> = {
  offer: "outline",
  expired: "danger",
  awaiting: "warning",
  confirmed: "info",
  ready: "success",
  partly_shipped: "info",
  shipped: "success",
  closed_remainder: "secondary",
  cancelled: "outline",
};

const STATE_KEYS = {
  offer: "state.offer",
  expired: "state.expired",
  awaiting: "state.awaiting",
  confirmed: "state.confirmed",
  ready: "state.ready",
  partly_shipped: "state.partly_shipped",
  shipped: "state.shipped",
  closed_remainder: "state.closed_remainder",
  cancelled: "state.cancelled",
} as const;

const PICKUP_STATE_KEYS = {
  ready: "state.readyPickup",
  partly_shipped: "state.partly_picked_up",
  shipped: "state.picked_up",
} as const;

const PAYMENT_KEYS = {
  unpaid: "payment.unpaid",
  advance: "payment.advance",
  partly_paid: "payment.partly_paid",
  paid: "payment.paid",
} as const;

const ORIGIN_KEYS = {
  imported: "orders.origin.imported",
  message: "orders.origin.message",
  link: "orders.origin.link",
  standing: "orders.origin.standing",
} as const;

const SOURCE_KEYS = {
  customer: "lines.source.customer",
  list_row: "lines.source.list_row",
  list_rule: "lines.source.list_rule",
  base: "lines.source.base",
  typed: "lines.source.typed",
} as const;

const DOCUMENT_KEYS = {
  reserved: "documents.reserved",
  waiting_approval: "documents.waiting_approval",
  sent_back: "documents.sent_back",
  shipped: "documents.shipped",
  cancelled: "documents.cancelled",
  return_expected: "documents.return_expected",
  returned: "documents.returned",
} as const;

/** A line's state from its quantities, in the order's delivery or pickup words. */
export function LineStateBadge({
  state,
  fulfillment,
}: {
  state: string;
  fulfillment?: string | null;
}) {
  const { t } = useTranslation("sales");
  const pickup = isPickup(fulfillment);
  const badge = (text: string, variant: Variant) =>
    text ? <Badge variant={variant}>{text}</Badge> : null;
  switch (state) {
    case "waiting":
      return badge(t("lines.state.waiting"), "warning");
    case "available":
      return badge(t("lines.state.available"), "info");
    case "partly_available":
      return badge(t("lines.state.partly_available"), "info");
    case "sent_back":
      return badge(t("lines.state.sent_back"), "warning");
    case "ready":
      return badge(
        pickup ? t("lines.state.readyPickup") : t("lines.state.ready"),
        "success",
      );
    case "partly_ready":
      return badge(t("lines.state.partly_ready"), "info");
    case "handed_over":
      return badge(
        pickup
          ? t("lines.state.handedOverPickup")
          : t("lines.state.handed_over"),
        "success",
      );
    case "partly_handed_over":
      return badge(
        pickup
          ? t("lines.state.partlyHandedOverPickup")
          : t("lines.state.partly_handed_over"),
        "info",
      );
    default:
      return null;
  }
}

/** Whether the API's word for something is one the catalogue has words for. */
function isKnown<T extends object>(
  keys: T,
  value: string | null | undefined,
): value is Extract<keyof T, string> {
  return value != null && Object.hasOwn(keys, value);
}

export function LateBadge() {
  const { t } = useTranslation("sales");
  return <Badge variant="danger">{t("state.late")}</Badge>;
}

/** An order's state as the lines and the WZs say it; "late" wins over the rest. */
export function OrderStateBadge({
  state,
  late,
  fulfillment,
}: {
  state: string;
  late?: boolean;
  fulfillment?: string | null;
}) {
  const { t } = useTranslation("sales");
  if (late) return <LateBadge />;
  const pickup = isPickup(fulfillment);
  const key =
    pickup && isKnown(PICKUP_STATE_KEYS, state)
      ? PICKUP_STATE_KEYS[state]
      : isKnown(STATE_KEYS, state)
        ? STATE_KEYS[state]
        : null;
  return (
    <Badge variant={VARIANTS[state] ?? "outline"}>{key ? t(key) : state}</Badge>
  );
}

export function PaymentStateBadge({ state }: { state: string }) {
  const { t } = useTranslation("sales");
  return (
    <Badge
      variant={
        state === "paid" ? "success" : state === "unpaid" ? "outline" : "info"
      }
    >
      {isKnown(PAYMENT_KEYS, state) ? t(PAYMENT_KEYS[state]) : state}
    </Badge>
  );
}

/** Where an order came from, in words; a typed order has nothing to say. */
export function OriginLabel({ origin }: { origin: string }) {
  const { t } = useTranslation("sales");
  return <>{isKnown(ORIGIN_KEYS, origin) ? t(ORIGIN_KEYS[origin]) : origin}</>;
}

/** Where a line's price came from, in words. */
export function PriceSource({
  source,
  name,
}: {
  source: string;
  name?: string | null;
}) {
  const { t } = useTranslation("sales");
  return (
    <>
      {isKnown(SOURCE_KEYS, source)
        ? t(SOURCE_KEYS[source], { name: name ?? "" })
        : source}
    </>
  );
}

/** What a WZ of the order is doing, in words. */
export function DocumentStateLabel({ state }: { state: string }) {
  const { t } = useTranslation("sales");
  return <>{isKnown(DOCUMENT_KEYS, state) ? t(DOCUMENT_KEYS[state]) : state}</>;
}

/** How a payment was made, in words; a legacy stored value is shown as it is. */
export function PaymentMethodLabel({ method }: { method: string | null }) {
  const { t } = useTranslation("sales");
  if (!method) return null;
  return (
    <>
      {isKnown(PAYMENT_METHOD_KEYS, method)
        ? t(PAYMENT_METHOD_KEYS[method])
        : method}
    </>
  );
}
