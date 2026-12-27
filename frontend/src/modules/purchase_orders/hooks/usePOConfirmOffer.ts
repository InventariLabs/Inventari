import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useHasPermission } from "@/module-sdk";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatMoney } from "@/utils/formatters";
import type { PurchaseOrder } from "../types/purchase-orders";
import {
  usePOApprovalRequirement,
  usePOApprovalWorkflowConfigured,
  usePOSettings,
} from "./usePurchaseOrders";

const NAMED = "named_approvers_cannot_decide";
const ONLY_REQUESTER = "only_the_requester_can_decide";

/**
 * Why nobody could decide, the way out and what confirming does meanwhile, in
 * the parked request's words (`ApprovalDeadEndNotice`); differs by whether the
 * reader can grant access.
 */
function deadEndSentence(
  requirement: {
    undecidable_reason?: string | null;
    undecidable_stage?: string | null;
  },
  isAdmin: boolean,
  t: TFunction<["purchase_orders", "approvals"]>,
  whatHappensMeanwhile: string,
): string {
  const reason = requirement.undecidable_reason;
  const inApprovals = (key: string) => t(key, { ns: "approvals" });
  const cause =
    reason === NAMED
      ? inApprovals("request.deadEndCauseNamedUnknown")
      : reason === ONLY_REQUESTER
        ? inApprovals("request.deadEndCauseOnlyRequester")
        : inApprovals("request.deadEndCauseNoApprover");
  const wayOut = !isAdmin
    ? reason === NAMED
      ? inApprovals("request.deadEndStepAskAdminNamedUnknown")
      : inApprovals("request.deadEndStepAskAdminApprove")
    : reason === NAMED
      ? inApprovals("request.deadEndStepGrantNamedUnknown")
      : reason === ONLY_REQUESTER
        ? `${inApprovals("request.deadEndStepGrantApprove")} ${inApprovals("request.deadEndStepAllowSelf")}`
        : inApprovals("request.deadEndStepGrantApprove");
  // The title has no full stop on its own; inline it needs one.
  return [
    `${inApprovals("request.deadEndTitle")}.`,
    cause,
    wayOut,
    whatHappensMeanwhile,
  ].join(" ");
}

/**
 * An order needing approval joins the queue, maybe with nobody to decide, or is
 * refused without a workflow.
 */
function queueSentence(
  workflowMissing: boolean,
  canConfigure: boolean,
  requirement:
    | {
        approval_solvable?: boolean;
        undecidable_reason?: string | null;
        undecidable_stage?: string | null;
      }
    | undefined,
  isAdmin: boolean,
  t: TFunction<["purchase_orders", "approvals"]>,
): string {
  if (workflowMissing) {
    return canConfigure
      ? t("approvalWorkflowMissingForAdmin")
      : t("confirmOrderNoWorkflow");
  }
  if (requirement?.approval_solvable === false) {
    return deadEndSentence(
      requirement,
      isAdmin,
      t,
      t("confirmOrderDeadEndWaits", {
        stage: requirement.undecidable_stage ?? "",
      }),
    );
  }
  return t("confirmOrderDescriptionApproval");
}

/**
 * `message` is the dialog's sentence; `refused` means the server would refuse,
 * so offer the way out instead of the button.
 */
export interface POConfirmOffer {
  /** What confirming this order does, for the dialog to say. */
  message: string;
  /** The server refuses the confirmation: no approval workflow exists. */
  refused: boolean;
}

/**
 * What confirming this order will do, from the organization's settings.
 * `_is_approval_required` (backend `_service_workflow.py`): flag on: queue;
 * flag off, no threshold: never; flag off with threshold: the net total decides
 * (another currency or an unpriced total goes to the queue). The comparison stays
 * the backend's. The server's answer, once in, decides queue and dead end; this
 * reading stands in until then and with approvals off. `refused`: approval
 * needed and no workflow (`po_approval_workflow_missing`).
 */
export function usePOConfirmOffer(po: PurchaseOrder | null): POConfirmOffer {
  const { t } = useTranslation(["purchase_orders", "approvals"]);
  const isAdmin = useHasPermission("admin:access");
  const { data: settings } = usePOSettings();
  const requirement = usePOApprovalRequirement(po);
  // With no workflow there is no queue to promise: the confirmation is refused.
  const workflowMissing = usePOApprovalWorkflowConfigured() === false;
  const canConfigure = useHasPermission("approvals:configure");
  const orgCurrency = useOrganizationCurrency();

  const threshold = settings?.approval_threshold ?? null;
  const crossCurrency =
    !!po?.currency && !!orgCurrency && po.currency !== orgCurrency;
  const totalUnstatable = (po?.lines ?? []).some(
    (line) => line.unit_price == null,
  );

  const queued =
    requirement?.approval_required ??
    (settings?.approval_required ||
      (threshold != null && (crossCurrency || totalUnstatable)));

  if (queued) {
    const consequence = queueSentence(
      workflowMissing,
      canConfigure,
      requirement,
      isAdmin,
      t,
    );
    // Pricing the lines helps only where the threshold is the sole rule.
    const message =
      threshold != null &&
      !settings?.approval_required &&
      !crossCurrency &&
      totalUnstatable
        ? `${t("confirmOrderUnpriced", {
            threshold: formatMoney(threshold, orgCurrency),
          })} ${consequence}`
        : consequence;
    return { message, refused: workflowMissing };
  }
  if (threshold != null) {
    return {
      message: t("confirmOrderDescriptionThreshold", {
        threshold: formatMoney(threshold, orgCurrency),
      }),
      refused: false,
    };
  }
  return { message: t("confirmOrderDescription"), refused: false };
}

/**
 * Asking parks the order whatever the rules, so only the server's answer on who
 * can decide matters; the plain sentence until then.
 */
export function usePORequestApprovalMessage(po: PurchaseOrder): string {
  const { t } = useTranslation(["purchase_orders", "approvals"]);
  const isAdmin = useHasPermission("admin:access");
  const requirement = usePOApprovalRequirement(po);

  return requirement?.approval_solvable === false
    ? deadEndSentence(
        requirement,
        isAdmin,
        t,
        t("requestApprovalDeadEndWaits", {
          number: po.number,
          stage: requirement.undecidable_stage ?? "",
        }),
      )
    : t("requestApprovalDescription", { number: po.number });
}
