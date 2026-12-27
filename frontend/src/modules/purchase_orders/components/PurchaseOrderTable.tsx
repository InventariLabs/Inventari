import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Table, Th } from "@/module-sdk";
import { formatDate, formatMoney, toAmount } from "@/utils/formatters";
import type { PurchaseOrderRow } from "@/modules/purchase_orders/types/purchase-orders";
import { STATUS_COLORS } from "@/modules/purchase_orders/lib/statusColors";
import { hasReceivedGoods } from "@/modules/purchase_orders/lib/received";
import {
  OverdueBadge,
  ReceiptProgress,
  RowActions,
  buildReceiptProgress,
  isOverdue,
} from "./PurchaseOrderListItem";

interface Props {
  purchaseOrders: PurchaseOrderRow[];
  canWrite: boolean;
  canManage: boolean;
  onView: (po: PurchaseOrderRow) => void;
  onEdit: (po: PurchaseOrderRow) => void;
  onConfirm: (po: PurchaseOrderRow) => void;
  onCancel: (po: PurchaseOrderRow) => void;
  onClose: (po: PurchaseOrderRow) => void;
}

/**
 * The desktop list of purchase orders: a `<table>` (§14.1), so the received
 * counter sits under a header that says what it counts and the scheduled date
 * sits where an overdue flag can follow it. A phone has rows of its own.
 */
export function PurchaseOrderTable({
  purchaseOrders,
  canWrite,
  canManage,
  onView,
  onEdit,
  onConfirm,
  onCancel,
  onClose,
}: Props) {
  const { t, i18n } = useTranslation("purchase_orders");
  const lang = i18n.language?.substring(0, 2) ?? "en";
  return (
    <div className="relative overflow-x-auto rounded-lg border border-border bg-surface-card">
      <Table caption={t("title")} className="min-w-[860px]">
        <thead>
          <tr>
            <Th>{t("columns.number")}</Th>
            <Th>{t("columns.status")}</Th>
            <Th>{t("columns.supplier")}</Th>
            <Th className="text-right">{t("columns.lines")}</Th>
            <Th>{t("columns.scheduled")}</Th>
            <Th>{t("columns.received")}</Th>
            <Th className="text-right">{t("columns.total")}</Th>
            {canWrite && (
              <Th>
                <span className="sr-only">{t("columns.actions")}</span>
              </Th>
            )}
          </tr>
        </thead>
        <tbody>
          {purchaseOrders.map((po) => {
            const receipt = buildReceiptProgress(po);
            return (
              <tr
                key={po.id}
                className="border-b border-border last:border-b-0 hover:bg-surface-raised"
              >
                <td className="px-4 py-2.5">
                  <Button
                    size="content"
                    type="button"
                    variant="ghost"
                    onClick={() => onView(po)}
                    className="px-0 py-2 min-h-touch md:min-h-10 font-medium text-on"
                  >
                    {po.number}
                  </Button>
                </td>
                <td className="px-4 py-2.5">
                  <Badge variant={STATUS_COLORS[po.status] ?? "default"}>
                    {t(`status.${po.status}`)}
                  </Badge>
                </td>
                <td className="px-4 py-2.5 text-on-secondary">
                  {po.partner_name ?? "—"}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">
                  {t("lines", { count: po.line_count })}
                </td>
                <td className="px-4 py-2.5 text-on-secondary">
                  {po.scheduled_date ? (
                    <>
                      {formatDate(po.scheduled_date)}
                      {isOverdue(po) && <OverdueBadge po={po} />}
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-4 py-2.5 text-on-secondary">
                  {receipt ? <ReceiptProgress groups={receipt} /> : "—"}
                </td>
                <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                  {po.total_gross === null ? (
                    <span className="font-normal text-on-muted">
                      {t("noPriceYet")}
                    </span>
                  ) : (toAmount(po.total_gross) ?? 0) > 0 ? (
                    formatMoney(po.total_gross, po.currency, lang)
                  ) : (
                    "—"
                  )}
                </td>
                {canWrite && (
                  <td className="px-4 py-2.5">
                    <RowActions
                      number={po.number}
                      status={po.status}
                      hasReceived={hasReceivedGoods(po)}
                      canWrite={canWrite}
                      canManage={canManage}
                      onEdit={() => onEdit(po)}
                      onConfirm={() => onConfirm(po)}
                      onCancel={() => onCancel(po)}
                      onClose={() => onClose(po)}
                    />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </Table>
    </div>
  );
}
