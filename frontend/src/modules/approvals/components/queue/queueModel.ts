import type { TFunction } from "i18next";

import type {
  ApprovalRequest,
  ApprovalTargetSummary,
} from "@/modules/approvals/api/approvals";
import { OPEN_APPROVAL_STATES } from "@/modules/approvals/approvalStates";

const OPEN = new Set(OPEN_APPROVAL_STATES.split(","));

export function isOpenRequest(request: ApprovalRequest): boolean {
  return OPEN.has(request.status);
}

// Keys, so labels follow the locale.
const TARGET_TYPE_KEYS: Record<string, string> = {
  document: "approvals:dashboard.targetTypes.document",
  equipment_checkout: "approvals:dashboard.targetTypes.equipmentCheckout",
  purchase_order: "approvals:dashboard.targetTypes.purchaseOrder",
};

const DOC_TYPE_KEYS: Record<string, string> = {
  IN: "approvals:dashboard.docTypes.IN",
  OUT: "approvals:dashboard.docTypes.OUT",
  INT: "approvals:dashboard.docTypes.INT",
  INTERNAL_IN: "approvals:dashboard.docTypes.INTERNAL_IN",
  INTERNAL_OUT: "approvals:dashboard.docTypes.INTERNAL_OUT",
  CORRECTION: "approvals:dashboard.docTypes.CORRECTION",
  SCRAP: "approvals:dashboard.docTypes.SCRAP",
};

const OUTCOME_KEYS: Record<string, string> = {
  other: "approvals:queue.route.outcome.other",
  document: "approvals:queue.route.outcome.document",
  documentPosted: "approvals:queue.route.outcome.documentPosted",
  equipment_checkout: "approvals:queue.route.outcome.equipment_checkout",
  purchase_order: "approvals:queue.route.outcome.purchase_order",
};

/** What an approval leads to, for a kind of target. */
export function outcomeLabel(t: TFunction, kind: string): string {
  return t(OUTCOME_KEYS[kind] ?? OUTCOME_KEYS.other);
}

/** A document is named by its type ("Delivery"), anything else by its kind. */
export function kindLabel(t: TFunction, request: ApprovalRequest): string {
  const docType = request.target_summary?.type;
  if (docType) {
    const known = DOC_TYPE_KEYS[docType];
    return known ? t(known) : docType;
  }
  const key = TARGET_TYPE_KEYS[request.target_type];
  return key ? t(key) : request.target_type;
}

/** The target's number; a document with no summary was deleted. */
export function requestNumber(t: TFunction, request: ApprovalRequest): string {
  if (request.target_summary?.number) return request.target_summary.number;
  return request.target_type === "document"
    ? t("approvals:dashboard.targetDeleted")
    : `${request.target_id.slice(0, 8)}…`;
}

/** Source and target of a movement that has no partner to be named by. */
export function locationRoute(
  t: TFunction,
  summary: ApprovalTargetSummary | null | undefined,
): string | null {
  if (!summary) return null;
  const { source_location_name: from, target_location_name: to } = summary;
  if (!from && !to) return null;
  return t("approvals:dashboard.locationRoute", {
    from: from ?? "—",
    to: to ?? "—",
  });
}

/** What a row is recognised by: who it is with, or where the goods go. */
export function requestTitle(t: TFunction, request: ApprovalRequest): string {
  const summary = request.target_summary;
  return (
    summary?.partner_name ??
    locationRoute(t, summary) ??
    requestNumber(t, request)
  );
}

/** Since when the current stage has been waiting. */
function waitingSince(request: ApprovalRequest): string {
  const approvals = request.decisions.filter(
    (d) => d.status === "APPROVED" && d.decided_at,
  );
  return (approvals.at(-1)?.decided_at as string) ?? request.created_at;
}

const DAY = 24 * 60 * 60 * 1000;

/** Calendar days, so last evening reads "since yesterday" this morning. */
export function sinceLabel(
  t: TFunction,
  request: ApprovalRequest,
  now: Date = new Date(),
): string {
  const then = new Date(waitingSince(request));
  const days = Math.round(
    (new Date(now).setHours(0, 0, 0, 0) - then.setHours(0, 0, 0, 0)) / DAY,
  );
  if (days <= 0) return t("approvals:queue.sinceToday");
  if (days === 1) return t("approvals:queue.sinceYesterday");
  return t("approvals:queue.sinceDays", { count: days });
}

/** When a closed request was closed. */
export function closedAt(request: ApprovalRequest): string {
  return (
    request.cancelled_at ??
    request.decisions.filter((d) => d.decided_at).at(-1)?.decided_at ??
    request.created_at
  );
}
