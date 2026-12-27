import { useTranslation } from "react-i18next";
import {
  StatusTimeline,
  type StatusTimelineStep,
} from "@/components/ui/StatusTimeline";
import type { PurchaseOrder } from "../types/purchase-orders";

/**
 * The approval fields the ladder reads. Structural, so the approvals module's
 * request fits without importing its type.
 */
export interface POApprovalTrace {
  status: string;
  created_at: string;
  decisions: { status: string; decided_at?: string | null }[];
}

interface POStatusTimelineProps {
  po: PurchaseOrder;
  /** The order's approval request in any state; null if there never was one. */
  approval?: POApprovalTrace | null;
  /** When the last receipt was posted; the order keeps no completion date. */
  completedAt?: string | null;
  formatDate: (dateStr: string | null) => string;
  /** The steps side by side at a phone's width. */
  across?: boolean;
}

/**
 * Draft → Confirmed → Completed, with an approval rung for every order that went
 * through one: built from its history, not the current status, so the rung stays
 * after the decision.
 */
function approvalDate(approval: POApprovalTrace): string | null {
  // The decision date (the last approving one let the order through), else when
  // it was asked for.
  const approved = approval.decisions
    .filter((d) => d.status === "APPROVED" && d.decided_at)
    .map((d) => d.decided_at as string)
    .sort();
  return approved[approved.length - 1] ?? approval.created_at ?? null;
}

function buildSteps(
  po: PurchaseOrder,
  approval: POApprovalTrace | null | undefined,
  completedAt: string | null,
): Omit<StatusTimelineStep, "label">[] {
  // Includes decided requests; a withdrawn (`CANCELLED`) one does not count.
  const wentThroughApproval =
    po.status === "PENDING_APPROVAL" ||
    (approval != null && approval.status !== "CANCELLED");

  if (po.status === "CANCELLED") {
    return [
      { key: "DRAFT", date: po.created_at, state: "complete" },
      ...(wentThroughApproval && approval
        ? [
            {
              key: "PENDING_APPROVAL",
              date: approvalDate(approval),
              state: "complete" as const,
            },
          ]
        : []),
      { key: "CANCELLED", date: po.cancelled_at ?? null, state: "current" },
    ];
  }

  const last = po.status === "CLOSED" ? "CLOSED" : "COMPLETED";
  const ordered: string[] = wentThroughApproval
    ? ["DRAFT", "PENDING_APPROVAL", "CONFIRMED", last]
    : ["DRAFT", "CONFIRMED", last];
  const currentIndex = ordered.indexOf(po.status);
  const dateFor = (status: string) =>
    status === "DRAFT"
      ? po.created_at
      : status === "PENDING_APPROVAL"
        ? approval
          ? approvalDate(approval)
          : null
        : status === "CONFIRMED"
          ? (po.confirmed_at ?? null)
          : po.status === "COMPLETED"
            ? completedAt
            : null;

  return ordered.map((status, index) => ({
    key: status,
    date: dateFor(status),
    state:
      index < currentIndex
        ? "complete"
        : index === currentIndex
          ? "current"
          : "upcoming",
  }));
}

export function POStatusTimeline({
  po,
  approval,
  completedAt = null,
  formatDate,
  across,
}: POStatusTimelineProps) {
  const { t } = useTranslation("purchase_orders");

  return (
    <StatusTimeline
      title={t("detail.statusProgress")}
      steps={buildSteps(po, approval, completedAt).map((step) => ({
        ...step,
        label: t(`status.${step.key}`),
      }))}
      formatDate={formatDate}
      across={across}
    />
  );
}
