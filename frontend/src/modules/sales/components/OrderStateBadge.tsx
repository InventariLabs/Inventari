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

const STATE_KEYS = {
  offer: "state.offer",
  expired: "state.expired",
  awaiting: "state.awaiting",
  confirmed: "state.confirmed",
  partly_shipped: "state.partly_shipped",
  shipped: "state.shipped",
  closed_remainder: "state.closed_remainder",
  cancelled: "state.cancelled",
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

const RESERVE_KEYS = {
  full: "lines.reserve.full",
  partial: "lines.reserve.partial",
  none: "lines.reserve.none",
} as const;

/** Whether the API's word for something is one the catalogue has words for. */
function isKnown<T extends object>(
  keys: T,
  value: string | null | undefined,
): value is Extract<keyof T, string> {
  return value != null && Object.hasOwn(keys, value);
}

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
  return (
    <Badge variant={VARIANTS[state] ?? "outline"}>
      {isKnown(STATE_KEYS, state) ? t(STATE_KEYS[state]) : state}
    </Badge>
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

/** How much of a line is held, in words. */
export function ReserveLabel({ state }: { state: string }) {
  const { t } = useTranslation("sales");
  return <>{isKnown(RESERVE_KEYS, state) ? t(RESERVE_KEYS[state]) : state}</>;
}
