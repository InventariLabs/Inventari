import { useTranslation } from "react-i18next";

import {
  Card,
  FoldRow,
  formatDateInZone,
  formatDateTime,
  formatQuantityLocalized,
  RecordFrame,
  useRecordOnPhone,
} from "@/module-sdk";

import type { OrderHistoryEntry, Order } from "../api/sales";
import { OriginLabel } from "./OrderStateBadge";

/** What happened to an order a customer sent, oldest first. */
export function OrderHistory({ order }: { order: Order }) {
  const { t } = useTranslation("sales");
  const onPhone = useRecordOnPhone();
  const { asked } = order;
  if (!asked) return null;
  const lines = asked.lines
    .map(
      (line) =>
        `${formatQuantityLocalized(t, line.quantity, line.unit)} × ${line.name}`,
    )
    .join(", ");
  const told = (entry: OrderHistoryEntry) => {
    if (entry.kind === "receipt_mailed") {
      return t("history.receiptMailed", { email: entry.email ?? "" });
    }
    const notified = t("history.notified", {
      names: (entry.names ?? []).join(", "),
    });
    return entry.email
      ? `${notified} · ${t("history.mailTo", { email: entry.email })}`
      : notified;
  };
  const refused =
    order.status === "CANCELLED" &&
    order.ended_by === "seller" &&
    !order.confirmed_at;
  const entries = (
    <ol className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
      <Entry at={order.created_at}>
        <OriginLabel origin={order.origin} />
        {`: ${lines}`}
        {asked.wanted_date
          ? `, ${t("history.forDay", {
              date: formatDateInZone(asked.wanted_date, undefined),
            })}`
          : ""}
      </Entry>
      {(order.history ?? []).map((entry) => (
        <Entry key={`${entry.at}-${entry.kind}`} at={entry.at}>
          {told(entry)}
        </Entry>
      ))}
      {order.confirmed_at ? (
        <Entry at={order.confirmed_at}>{t("history.confirmed")}</Entry>
      ) : null}
      {order.ended_at ? (
        <Entry at={order.ended_at}>
          {order.ended_by === "customer"
            ? t("history.withdrawn")
            : refused
              ? t("history.refused", {
                  name: order.ended_by_name ?? "—",
                  reason: order.ended_reason ?? "",
                })
              : t("history.cancelled", {
                  name: order.ended_by_name ?? "—",
                })}
        </Entry>
      ) : null}
    </ol>
  );
  if (onPhone) {
    return (
      <RecordFrame>
        <FoldRow title={t("history.title")} data-testid="order-history">
          {entries}
        </FoldRow>
      </RecordFrame>
    );
  }
  return (
    <Card className="p-4">
      <h2 className="m-0 mb-2 text-sm md:text-base font-semibold">
        {t("history.title")}
      </h2>
      {entries}
    </Card>
  );
}

function Entry({ at, children }: { at: string; children: React.ReactNode }) {
  return (
    <li className="flex flex-wrap gap-x-3">
      <span className="text-on-muted tabular-nums">{formatDateTime(at)}</span>
      <span className="min-w-0 flex-[1_1_220px] break-words">{children}</span>
    </li>
  );
}
