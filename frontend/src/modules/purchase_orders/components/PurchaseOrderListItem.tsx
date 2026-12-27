import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { CheckCircle, XCircle, PencilLine, PackageCheck } from "lucide-react";
import { ActionMenu, type ActionMenuAction } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/utils";
import { PHONE_QUERY, PhoneListRow } from "@/module-sdk";
import {
  formatDate,
  formatMoney,
  formatQuantityValue,
} from "@/utils/formatters";
import { unitLabel } from "@/lib/i18nHelpers";
import type { PurchaseOrderRow } from "@/modules/purchase_orders/types/purchase-orders";
import { STATUS_COLORS } from "@/modules/purchase_orders/lib/statusColors";
import { hasReceivedGoods } from "@/modules/purchase_orders/lib/received";

interface Props {
  purchaseOrder: PurchaseOrderRow;
  /** Whether this account may change the order — the row's actions are writes. */
  canWrite: boolean;
  /** Cancelling and closing answer to `purchase_orders:manage`, a step above writing. */
  canManage: boolean;
  onEdit: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onClose: () => void;
}

/**
 * A phone row in three lines: number and status; supplier and amount; delivery
 * day and quantity.
 */
function PurchaseOrderListItem({
  purchaseOrder: po,
  canWrite,
  canManage,
  onEdit,
  onConfirm,
  onCancel,
  onClose,
}: Props) {
  const { t, i18n } = useTranslation("purchase_orders");
  const lang = i18n.language?.substring(0, 2) ?? "en";
  // An order with no lines adds up to zero, which is not its price.
  const hasPrice = po.total_gross !== null && po.line_count > 0;

  return (
    <PhoneListRow
      data-testid="purchase-order-card"
      title={po.number}
      to={`/purchase-orders/${po.id}`}
      badges={
        <Badge variant={STATUS_COLORS[po.status] ?? "default"}>
          {t(`status.${po.status}`)}
        </Badge>
      }
      value={
        hasPrice ? (
          formatMoney(po.total_gross, po.currency, lang)
        ) : (
          <span className="text-sm font-normal text-on-muted">
            {t("row.noPrice")}
          </span>
        )
      }
      footer={<DeliveryLines po={po} />}
      action={
        canWrite ? (
          <RowActions
            number={po.number}
            status={po.status}
            hasReceived={hasReceivedGoods(po)}
            canWrite={canWrite}
            canManage={canManage}
            onEdit={onEdit}
            onConfirm={onConfirm}
            onCancel={onCancel}
            onClose={onClose}
          />
        ) : undefined
      }
    >
      <p
        className={cn(
          "truncate text-sm",
          po.partner_name ? "text-on-secondary" : "text-on-muted",
        )}
      >
        {po.partner_name ?? t("row.noSupplier")}
      </p>
    </PhoneListRow>
  );
}

/**
 * Due date and how much has come. Several units have no single figure: line
 * count, plus one line per unit.
 */
function DeliveryLines({ po }: { po: PurchaseOrderRow }) {
  const { t } = useTranslation("purchase_orders");
  const overdue = isOverdue(po);
  // A completed order got what it ordered; one closed short did not.
  const receipt = po.status === "COMPLETED" ? null : buildReceiptProgress(po);
  const single = receipt?.length === 1 ? receipt[0] : null;
  const date = formatDate(po.scheduled_date);
  return (
    <div className="text-xs text-on-muted">
      <p className="flex flex-wrap justify-between gap-x-2">
        <span className={cn(overdue && "text-on-danger")}>
          {!po.scheduled_date
            ? t("row.noDate")
            : overdue
              ? t("row.overdue", { date })
              : t("row.delivery", { date })}
        </span>
        <span className="tabular-nums">
          {single
            ? t("row.received", {
                received: formatQuantityValue(single.received),
                ordered: formatQuantityValue(single.ordered),
              })
            : t("lines", { count: po.line_count })}
        </span>
      </p>
      {receipt && !single && (
        <p className="tabular-nums">
          {t("receivedProgressPerUnit", { progress: perUnit(t, receipt) })}
        </p>
      )}
    </div>
  );
}

/** Only a confirmed order awaits delivery; a draft's date is a plan. */
export function isOverdue(po: PurchaseOrderRow, now = new Date()): boolean {
  if (po.status !== "CONFIRMED" || !po.scheduled_date) return false;
  const today = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
  return po.scheduled_date.slice(0, 10) < today;
}

export function OverdueBadge({ po }: { po: PurchaseOrderRow }) {
  const { t } = useTranslation("purchase_orders");
  return (
    <Badge
      variant="danger"
      className="ml-1.5"
      title={t("overdueHint", { date: formatDate(po.scheduled_date) })}
    >
      {t("overdue")}
    </Badge>
  );
}

/** Units received against units ordered, while an order is being fulfilled. */
interface ReceiptUnitProgress {
  unit: string | null;
  received: number;
  ordered: number;
}

/** One figure per unit: quantities of different units are never added together. */
export function buildReceiptProgress(
  po: PurchaseOrderRow,
): ReceiptUnitProgress[] | null {
  // Finished orders keep the figure; a blank reads as "nothing arrived".
  if (
    (po.status !== "CONFIRMED" &&
      po.status !== "COMPLETED" &&
      po.status !== "CLOSED") ||
    po.line_count === 0
  )
    return null;
  // Summed per unit by the server, in the order the lines first name them.
  const groups = po.unit_progress.map((group) => ({
    unit: group.unit,
    received: Number(group.received),
    ordered: Number(group.ordered),
  }));
  const ordered = groups.reduce((sum, group) => sum + group.ordered, 0);
  if (ordered <= 0) return null;
  return groups;
}

/** Each unit's own pair: "18/20 pcs. · 12.5/12.5 kg". */
function perUnit(t: TFunction, groups: ReceiptUnitProgress[]): string {
  return groups
    .map(
      (group) =>
        `${formatQuantityValue(group.received)}/${formatQuantityValue(
          group.ordered,
        )} ${unitLabel(t, group.unit) || t("units", { count: group.ordered })}`,
    )
    .join(" · ");
}

/**
 * One unit: a bar and its pair. Several: a pair each and no bar, which needs one
 * denominator. Lines without a unit form their own group.
 */
export function ReceiptProgress({ groups }: { groups: ReceiptUnitProgress[] }) {
  const { t } = useTranslation("purchase_orders");

  if (groups.length > 1) {
    const progress = perUnit(t, groups);
    return (
      <span
        className="ml-2 text-xs tabular-nums"
        title={t("receivedProgressPerUnit", { progress })}
      >
        {progress}
      </span>
    );
  }

  const single = groups[0];
  if (!single) return null;
  const label = t("receivedProgress", {
    received: formatQuantityValue(single.received),
    ordered: formatQuantityValue(single.ordered),
  });
  return (
    <span
      className="ml-2 inline-flex items-center gap-1.5 align-middle"
      title={label}
    >
      <span
        role="meter"
        aria-valuemin={0}
        aria-valuemax={single.ordered}
        aria-valuenow={single.received}
        aria-label={label}
        className="h-1 w-10 rounded-full bg-surface-inset overflow-hidden inline-block"
      >
        <span
          className="block h-full bg-accent-500"
          style={{
            width: `${Math.min(100, Math.round((single.received / single.ordered) * 100))}%`,
          }}
        />
      </span>
      <span className="text-xs tabular-nums">{perUnit(t, groups)}</span>
    </span>
  );
}

interface RowActionsProps {
  /** The order's number: the "⋯" button names the order it acts on. */
  number: string;
  status: PurchaseOrderRow["status"];
  /** Whether any goods arrived: a received order closes, it cannot cancel. */
  hasReceived: boolean;
  canWrite: boolean;
  canManage: boolean;
  onEdit: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onClose: () => void;
}

/**
 * Edit and Confirm in the row, cancel in the "⋯" menu; a phone puts all in the
 * menu. Readers without write get none, and cancel also needs
 * `purchase_orders:manage`, as its endpoint does.
 */
export function RowActions({
  number,
  status,
  hasReceived,
  canWrite,
  canManage,
  onEdit,
  onConfirm,
  onCancel,
  onClose,
}: RowActionsProps) {
  const { t } = useTranslation("purchase_orders");
  const isPhone = useMediaQuery(PHONE_QUERY);

  if (!canWrite) {
    return null;
  }

  const isDraft = status === "DRAFT";
  const canClose = canManage && status === "CONFIRMED" && hasReceived;
  const canCancel =
    canManage &&
    (isDraft ||
      status === "PENDING_APPROVAL" ||
      (status === "CONFIRMED" && !hasReceived));
  const edit: ActionMenuAction = {
    id: "edit",
    label: t("edit"),
    icon: <PencilLine className="w-4 h-4" />,
    onSelect: onEdit,
  };
  const confirm: ActionMenuAction = {
    id: "confirm",
    label: t("confirm"),
    icon: <CheckCircle className="w-4 h-4" />,
    onSelect: onConfirm,
  };
  const cancel: ActionMenuAction = {
    id: "cancel",
    label: t("cancelOrderAction"),
    icon: <XCircle className="w-4 h-4" />,
    onSelect: onCancel,
    destructive: true,
  };
  const close: ActionMenuAction = {
    id: "close",
    label: t("closeOrderAction"),
    icon: <PackageCheck className="w-4 h-4" />,
    onSelect: onClose,
    destructive: true,
  };
  const menu = [
    ...(isPhone && isDraft ? [edit, confirm] : []),
    ...(canClose ? [close] : []),
    ...(canCancel ? [cancel] : []),
  ];

  return (
    <div className="flex items-center gap-2 shrink-0">
      {!isPhone && isDraft && (
        <>
          <Button variant="ghost" size="sm" onClick={onEdit}>
            {t("edit")}
          </Button>
          <Button variant="secondary" size="sm" onClick={onConfirm}>
            <CheckCircle className="w-4 h-4 mr-1" />
            {t("confirm")}
          </Button>
        </>
      )}
      {menu.length > 0 && (
        <ActionMenu actions={menu} label={t("moreActionsFor", { number })} />
      )}
    </div>
  );
}

export default PurchaseOrderListItem;
