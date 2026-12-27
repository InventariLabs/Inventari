import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  CheckCircle,
  XCircle,
  Mail,
  Download,
  ListChecks,
  PackageCheck,
  PackagePlus,
  PencilLine,
} from "lucide-react";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/Button";
import { PageActions, PHONE_QUERY, useMediaQuery } from "@/module-sdk";
import type { PurchaseOrder } from "../types/purchase-orders";
import { hasReceivedGoods } from "../lib/received";
import type { POActionType } from "./POActionDialogs";

interface POActionBarProps {
  po: PurchaseOrder;
  canManage: boolean;
  /** The endpoint checks `approvals:approve`, not `purchase_orders:manage`. */
  canDecide: boolean;
  /** False leaves only the reads — the PDF. */
  canWrite: boolean;
  approvalsEnabled: boolean;
  /**
   * Whether the engine would take a request: an active `purchase_order` workflow
   * with a stage. `false` hides the request action; `undefined` (unanswered or
   * failed) keeps it, so the API has the last word.
   */
  workflowConfigured?: boolean | undefined;
  /** Whether an approval request is still waiting for a decision. */
  hasPendingApproval: boolean;
  /**
   * The approval card holds Approve, Reject and asking again, so the header does
   * not repeat them.
   */
  approvalCardShown?: boolean;
  /**
   * The request's `viewer_can_decide`. `null`/`undefined`: the server named no
   * viewer, so the permission alone decides and the buttons stay.
   */
  viewer_can_decide?: boolean | null;
  pdfPending: boolean;
  onEdit: () => void;
  onAction: (action: POActionType) => void;
  onDownloadPdf: () => void;
  /** Open the receive screen on this order. */
  onReceive: () => void;
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "outline";

interface POActionItem {
  key: string;
  label: string;
  icon: typeof PencilLine;
  variant: ButtonVariant;
  disabled?: boolean;
  /** Why the action is unavailable — a disabled button must say so. */
  disabledReason?: string;
  /** Destructive and rare: in the "⋯" menu, off the header row. */
  destructive?: boolean;
  /**
   * On a phone: the step due (`next`) or the one beside it (`second`). A disabled
   * action stays in the menu, its reason under the label.
   */
  role?: "next" | "second";
  onClick: () => void;
}

/**
 * A pending order: decide on its request, or ask again when the requester
 * withdrew it (nothing pending: deciding answers 409, and a plain request
 * wants DRAFT). The grant is not enough to decide: the server says
 * `viewer_can_decide: false` for one's own request. Deciding checks
 * `approvals:approve`, the other actions the order's write right.
 */
function pendingApprovalItems({
  po,
  canWrite,
  canManage,
  canDecide,
  canRequestApproval,
  hasPendingApproval,
  viewerCanDecide,
  approvalCardShown,
  t,
  onAction,
}: {
  po: PurchaseOrder;
  canWrite: boolean;
  canManage: boolean;
  canDecide: boolean;
  canRequestApproval: boolean;
  hasPendingApproval: boolean;
  viewerCanDecide: boolean;
  approvalCardShown: boolean;
  t: ReturnType<typeof useTranslation>["t"];
  onAction: (action: POActionType) => void;
}): POActionItem[] {
  if (!canWrite || po.status !== "PENDING_APPROVAL") return [];
  // The card handles open, withdrawn and rejected requests with the same gates;
  // two copies of Approve read as two decisions.
  if (approvalCardShown) return [];
  if (hasPendingApproval && canDecide && viewerCanDecide) {
    return [
      {
        key: "approve",
        label: t("approve"),
        icon: CheckCircle,
        variant: "primary",
        role: "next",
        onClick: () => onAction("approve"),
      },
      {
        key: "reject",
        label: t("reject"),
        icon: XCircle,
        variant: "danger",
        role: "second",
        onClick: () => onAction("reject"),
      },
    ];
  }
  if (!hasPendingApproval && canManage && canRequestApproval) {
    return [
      {
        key: "requestApproval",
        label: t("requestApproval"),
        icon: ListChecks,
        variant: "primary",
        role: "next",
        onClick: () => onAction("requestApproval"),
      },
    ];
  }
  return [];
}

/** The order's actions, for the page header. */
export function POActionBar({
  po,
  canManage,
  canDecide,
  canWrite,
  approvalsEnabled,
  workflowConfigured,
  hasPendingApproval,
  approvalCardShown = false,
  viewer_can_decide,
  pdfPending,
  onEdit,
  onAction,
  onDownloadPdf,
  onReceive,
}: POActionBarProps) {
  const { t } = useTranslation(["purchase_orders", "common"]);
  // As the approval slot does, or a requester who is also a manager is offered a
  // 409. `null` (no viewer named) falls back to the grant alone.
  const viewerCanDecide = viewer_can_decide !== false;
  // Without a workflow the request endpoint answers 409. The workflow list is
  // filtered by `approvals:read`, so this comes from its own endpoint;
  // unanswered keeps the offer.
  const canRequestApproval = approvalsEnabled && workflowConfigured !== false;

  const items: POActionItem[] = [];
  if (canWrite && po.status === "DRAFT") {
    items.push({
      key: "edit",
      label: t("edit"),
      icon: PencilLine,
      variant: "secondary",
      onClick: onEdit,
    });
    items.push({
      key: "confirm",
      label: t("confirm"),
      icon: CheckCircle,
      variant: "primary",
      role: "next",
      onClick: () => onAction("confirm"),
    });
    if (canRequestApproval) {
      items.push({
        key: "requestApproval",
        label: t("requestApproval"),
        icon: ListChecks,
        variant: "ghost",
        role: "second",
        onClick: () => onAction("requestApproval"),
      });
    }
  }
  items.push(
    ...pendingApprovalItems({
      po,
      canWrite,
      canManage,
      canDecide,
      canRequestApproval,
      hasPendingApproval,
      viewerCanDecide,
      approvalCardShown,
      t,
      onAction,
    }),
  );
  if (["CONFIRMED", "CLOSED", "COMPLETED"].includes(po.status)) {
    items.push({
      key: "downloadPdf",
      label: t("downloadPdf"),
      icon: Download,
      variant: "ghost",
      disabled: pdfPending,
      onClick: onDownloadPdf,
    });
  }
  if (canWrite && po.status === "CONFIRMED") {
    // Taken in on the receive screen, which loads the open lines and posts them in
    // one press. A parcel icon, unlike the PDF download's arrow.
    items.push({
      key: "receiveDelivery",
      label: t("receiveDelivery"),
      icon: PackagePlus,
      variant: "secondary",
      role: "next",
      // The receive screen finds the order through its supplier.
      disabled: !po.partner_id,
      disabledReason: t("receiveDeliveryNoPartner"),
      onClick: onReceive,
    });
  }
  if (canWrite && (po.status === "CONFIRMED" || po.status === "COMPLETED")) {
    items.push({
      key: "send",
      label: t("sendToVendor"),
      icon: Mail,
      variant: "ghost",
      // Beside "Receive delivery" while the goods are still to come.
      role: po.status === "CONFIRMED" ? "second" : undefined,
      // Orders confirmed before a supplier was required can still lack one.
      disabled: !po.partner_id,
      disabledReason: t("sendToVendorNoPartner"),
      onClick: () => onAction("send"),
    });
  }

  if (canWrite && canManage) {
    if (po.status === "CONFIRMED" && hasReceivedGoods(po)) {
      items.push({
        key: "close",
        label: t("closeOrderAction"),
        icon: PackageCheck,
        variant: "ghost",
        destructive: true,
        onClick: () => onAction("close"),
      });
    } else if (
      po.status === "DRAFT" ||
      po.status === "CONFIRMED" ||
      po.status === "PENDING_APPROVAL"
    ) {
      items.push({
        key: "cancel",
        label: t("cancelOrderAction"),
        icon: XCircle,
        variant: "ghost",
        destructive: true,
        onClick: () => onAction("cancel"),
      });
    }
  }
  return (
    <Actions
      items={items}
      moreLabel={t("moreActions", { ns: "purchase_orders" })}
    />
  );
}

/** A disabled button takes no pointer events, so its wrapper carries the `title`. */
function ReasonWrap({
  item,
  children,
}: {
  item: POActionItem;
  children: ReactNode;
}) {
  return (
    <span title={item.disabled ? item.disabledReason : undefined}>
      {children}
    </span>
  );
}

/**
 * Inline from `md`; a phone gets the step due in its bottom bar, the rest
 * behind the dots. Actions render once per viewport, so JSDOM can test both.
 */
function Actions({
  items,
  moreLabel,
}: {
  items: POActionItem[];
  moreLabel: string;
}) {
  const isPhone = useMediaQuery(PHONE_QUERY);

  if (items.length === 0) {
    return null;
  }

  if (isPhone) {
    return (
      <PageActions
        actions={items.map((item) => ({
          id: item.key,
          label: item.label,
          icon: <item.icon className="w-4 h-4" />,
          role: item.disabled ? undefined : item.role,
          destructive: item.destructive,
          disabled: item.disabled,
          description: item.disabled ? item.disabledReason : undefined,
          onSelect: item.onClick,
        }))}
      />
    );
  }

  const menu = items.filter((item) => item.destructive);
  return (
    <div className="flex items-center gap-2 shrink-0">
      {items
        .filter((item) => !item.destructive)
        .map((item) => (
          <ReasonWrap key={item.key} item={item}>
            <Button
              variant={item.variant}
              onClick={item.onClick}
              disabled={item.disabled}
            >
              <item.icon className="w-4 h-4 mr-1" />
              {item.label}
            </Button>
          </ReasonWrap>
        ))}
      {menu.length > 0 && (
        <ActionMenu
          label={moreLabel}
          actions={menu.map((item) => ({
            id: item.key,
            label: item.label,
            icon: <item.icon className="w-4 h-4" />,
            onSelect: item.onClick,
            destructive: true,
          }))}
        />
      )}
    </div>
  );
}
