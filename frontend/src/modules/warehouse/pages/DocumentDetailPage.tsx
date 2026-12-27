import { documentTitle } from "@/modules/warehouse/lib/documentTitle";
import {
  Fragment,
  useCallback,
  useState,
  useEffect,
  type ReactNode,
} from "react";
import { useParams, Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ListChecks } from "lucide-react";
import { toast } from "sonner";
import { todayIso } from "@/utils/formatters";
import { PHONE_QUERY } from "@/module-sdk";
import { Card } from "@/components/ui/Card";
import {
  InlineQueryError,
  QueryError,
  StaleRecordNotice,
} from "@/components/ui/QueryResult";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { extractApiError, isNotFoundError } from "@/lib/errors";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { TypedSlot } from "@/components/Slot";
import { DocumentHeaderActions } from "@/modules/warehouse/components/ModuleDocumentActions";
import { DocumentDetailExtra } from "@/modules/warehouse/components/DocumentLineExtra";
import { DocumentExecutionSection } from "@/modules/warehouse/components/DocumentExecutionSection";
import UnsavedCountNotice from "@/modules/warehouse/components/receiving/UnsavedCountNotice";
import { PreparedReceiptPanel } from "@/modules/warehouse/components/PreparedReceiptPanel";
import { awaitsAPerson } from "@/modules/warehouse/lib/preparedReceipt";
import { ApprovalRequiredNotice } from "@/modules/warehouse/components/ApprovalRequiredNotice";
import { DocumentApprovalCard } from "@/modules/warehouse/components/DocumentApprovalCard";
import { DocumentDetailLinesCard } from "@/modules/warehouse/components/DocumentDetailLinesCard";
import { RECEIPT_TYPES } from "@/modules/warehouse/components/LineTargetPicker";
import { DocumentValueTotals } from "@/modules/warehouse/components/DocumentValueTotals";
import { DocumentCorrectionsSection } from "@/modules/warehouse/components/DocumentCorrectionsSection";
import { DocumentDeliveryCosts } from "@/modules/warehouse/components/DocumentDeliveryCosts";
import {
  DocumentMetadataGrid,
  DocumentNotes,
} from "@/modules/warehouse/components/DocumentMetadataGrid";
import { DocumentExecutionPanel } from "@/modules/warehouse/components/DocumentExecutionPanel";
import { DocumentPackingStep } from "@/modules/warehouse/components/packing/DocumentPackingStep";
import { DocumentShipmentCard } from "@/modules/warehouse/components/shipping/DocumentShipmentCard";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { useAuthStore } from "@/store/authStore";
import {
  formatDate,
  formatDateTime,
  formatQuantityLocale,
} from "@/utils/formatters";
import { DocumentStatusBadge } from "@/modules/warehouse/components/DocumentStatusBadge";
import { DocumentPartnerTaxIdWarning } from "@/modules/warehouse/components/PartnerTaxIdWarning";
import { managerOnlyNoteKey } from "@/modules/warehouse/components/DocumentActionButtons";
import {
  executionPanelVisible,
  requirementUnknown,
  useApprovalGate,
  workingStatus,
} from "@/modules/warehouse/components/documentApprovalGate";
import { documentConfirmedAt } from "@/modules/warehouse/components/documentConfirmation";
import { DocumentStatusTimeline } from "@/modules/warehouse/components/DocumentStatusTimeline";
import DocumentDetailModals from "@/modules/warehouse/components/DocumentDetailModals";
import { DocumentScanSessionNotice } from "@/modules/warehouse/components/DocumentScanSessionNotice";
import { useDocumentScanSession } from "@/modules/warehouse/hooks/useDocumentScanSession";
import { useDocumentPartnerOptions } from "@/modules/warehouse/hooks/useDocumentPartnerOptions";
import { useDocumentByPath } from "@/modules/warehouse/hooks/useDocumentPlaces";
import {
  canCorrectDocument,
  cancelReleasesStock,
  mayBePlanned,
  UNDOABLE_DOCUMENT_TYPES,
  holdsGoodsBack,
  mayCancelOwnEmptyReceipt,
  postedNothing,
  type DocumentReference,
  type WarehouseDocument,
} from "@/modules/warehouse/types";
import {
  useDocument,
  useDocumentWorkflow,
  useDocumentCorrections,
  useDuplicateDocument,
  useSetLineTarget,
  useUpdateDocument,
} from "@/modules/warehouse/hooks/useDocuments";
import {
  useApproveDocument,
  useDocumentApproval,
  useDocumentApprovalRequirement,
  useRejectDocument,
  useRequestDocumentApproval,
} from "@/modules/warehouse/hooks/useDocumentApproval";
import { DocumentApprovalRejectedBanner } from "@/modules/warehouse/components/DocumentApprovalRejectedBanner";
import { useDocumentActions } from "@/modules/warehouse/hooks/useDocumentActions";
import { useCanDeleteDraft } from "@/modules/warehouse/hooks/useCanDeleteDraft";
import { useDocumentProfile } from "@/modules/warehouse/hooks/useDocumentProfile";
import { useDocumentDetailHashOpen } from "@/modules/warehouse/hooks/useDocumentDetailHashOpen";
import { useHashWindow } from "@/modules/warehouse/hooks/useHashWindow";
import type { ConfirmAction } from "@/modules/warehouse/hooks/useDocumentActions";
import { useModules } from "@/contexts/ModulesContext";

/** The request the banner and the approval card below may speak about.
 *
 * A rejection is the document's present only while the document is still
 * the draft the rejection left behind: there the banner's "edit and
 * re-submit" is the next step and the card's "Rejected · Request
 * Approval" is the way back. Reworked and confirmed again — under the
 * threshold, so no approval was needed and none is open — the request is
 * history: the header says CONFIRMED, and restating the rejection beside
 * it gave the reader two statuses at once and an action on a document
 * that no longer waits for one. The history stays in the approvals
 * module, and `null` is the slot's own word for "nothing waits here".
 *
 * `undefined` is passed through unchanged: the read has not landed, and
 * the card keeps saying nothing until it does.
 */
function speakingApproval<TApproval extends { status?: string }>(
  approval: TApproval | null | undefined,
  docStatus: string,
): TApproval | null | undefined {
  if (approval?.status !== "REJECTED") return approval;
  return docStatus === "DRAFT" ? approval : null;
}

/** Whether the page asks a person to decide on a receipt an assistant
 * prepared. A draft its approver rejected has its answer: the rejection
 * banner speaks for it. */
function asksForADecision(
  doc: WarehouseDocument | undefined,
  approval: { status?: string } | null | undefined,
): boolean {
  return (
    !!doc &&
    awaitsAPerson(doc) &&
    speakingApproval(approval, doc.status)?.status !== "REJECTED"
  );
}

/** The three fields the approval slot gets from this page, kept here so the
 * page's render stays a render.
 *
 * `approval` is the read that answers for the card — the type list cannot:
 * the server scopes it by `approvals:read`, so a request raised by somebody
 * else is invisible there and the card would offer "Request Approval" over an
 * open one. `docStatus` is what keeps that answer about the document as it
 * stands: a rejection the document has moved past is history (see
 * `speakingApproval`), and the card is handed none.
 *
 * `requestModule` names this module's own proxy endpoint, which the documents
 * router answers to `warehouse:write`, so the request button is gated on the
 * right the API checks.
 *
 * `requestConsequence` is the sentence the card asks with on a confirmed
 * document, where the request is a state change: the document goes back to
 * the approval queue and stays there.
 */
function approvalSlotData<TApproval extends { status?: string }>(
  approval: TApproval | null | undefined,
  docStatus: string,
  isConfirmed: boolean,
  t: (key: string) => string,
): {
  approval: TApproval | null | undefined;
  requestModule: string;
  requestConsequence: string | undefined;
} {
  return {
    approval: speakingApproval(approval, docStatus),
    requestModule: "warehouse",
    requestConsequence: isConfirmed
      ? t("confirmDialog.requestApprovalMessage")
      : undefined,
  };
}

/** The approval card's status and actions. A failed read is not "there is no
 * request": the card would offer Request Approval over one that is already
 * waiting, so it shows the failure with a retry instead. */
function DocumentApprovalSlot({
  docId,
  docStatus,
  isConfirmed,
  approvalQuery,
  requestApproval,
  t,
}: {
  docId: string;
  docStatus: string;
  isConfirmed: boolean;
  approvalQuery: ReturnType<typeof useDocumentApproval>;
  requestApproval: ReturnType<typeof useRequestDocumentApproval>;
  t: (key: string) => string;
}) {
  const approveDocument = useApproveDocument();
  const rejectDocument = useRejectDocument();
  if (approvalQuery.isError) {
    return (
      <InlineQueryError
        error={approvalQuery.error}
        onRetry={() => void approvalQuery.refetch()}
      />
    );
  }
  return (
    <TypedSlot
      name="approval_status_badge"
      data={{
        targetType: "document",
        targetId: docId,
        ...approvalSlotData(approvalQuery.data, docStatus, isConfirmed, t),
        onApprove: async (_requestId, notes) => {
          await approveDocument.mutateAsync({ docId, notes });
        },
        onRequest: async () => {
          await requestApproval.mutateAsync({ docId });
        },
        onReject: async (_requestId, notes) => {
          await rejectDocument.mutateAsync({ docId, notes });
        },
      }}
    />
  );
}

/** Why a draft's posting is held back, with the way to ask again. */
function ApprovalCheckFailed({
  isDraft,
  unknown,
  query,
}: {
  isDraft: boolean;
  unknown: boolean;
  query: ReturnType<typeof useDocumentApprovalRequirement>;
}) {
  const { t } = useTranslation("warehouse");
  if (!isDraft || !unknown) return null;
  return (
    <InlineQueryError
      // Null while a retry is in flight: the plain failure line stays.
      error={query.error}
      message={t("detail.approvalCheckFailed")}
      onRetry={() => void query.refetch()}
    />
  );
}

/** Says what is missing when a document waits because it has no value. */
function WaitingForAPrice({
  docStatus,
  requirement,
}: {
  docStatus: string;
  requirement: { value_unknown?: boolean } | undefined;
}) {
  const { t } = useTranslation("warehouse");
  if (docStatus !== "PENDING_APPROVAL" || !requirement?.value_unknown) {
    return null;
  }
  return (
    <p className="text-xs text-on-muted">{t("actions.approvalNoPriceHint")}</p>
  );
}

/**
 * The facts the confirm sentence is built from, read once.
 *
 * The profile answers whether an exception to "confirms straight through"
 * exists at all — a threshold somebody configured — and the
 * approval-requirement endpoint answers whether this document waits for an
 * approval and whether anybody can give it one. Without a threshold there is
 * no exception to name, so the sentence names none. The module
 * switch is the fourth fact for the same reason: with the approvals module
 * off the server's gate stands down entirely, so there is no queue for any
 * sentence to name.
 */
function confirmFacts(
  requirement:
    | {
        approval_required: boolean;
        workflow_configured: boolean;
        approval_solvable?: boolean;
        undecidable_reason?: string | null;
        undecidable_stage?: string | null;
      }
    | undefined,
  profile: { approval_threshold?: string | number | null } | undefined,
  approvalsEnabled: boolean,
  canConfigureApprovals: boolean,
): ConfirmFacts {
  const threshold = profile?.approval_threshold;
  return {
    required: approvalsEnabled && (requirement?.approval_required ?? false),
    workflowConfigured: requirement?.workflow_configured ?? false,
    canConfigureApprovals,
    hasThreshold: threshold != null && String(threshold).trim() !== "",
    approvalsEnabled,
    deadEnd:
      requirement?.approval_solvable === false
        ? {
            reason: requirement.undecidable_reason ?? null,
            stage: requirement.undecidable_stage ?? null,
          }
        : null,
  };
}

/** The confirm dialog's heading. The one-step action names its own, because
 * that sentence is built behind a branch the key checker cannot follow. */
export function confirmDialogTitle(
  confirmAction: ConfirmAction,
  t: (key: string, options?: Record<string, unknown>) => string,
  sendsForApproval = false,
): string {
  if (!confirmAction) return "";
  if (confirmAction === "postNow") {
    // The button said "Send for approval"; the dialog it opens says the same.
    return sendsForApproval
      ? t("confirmDialog.postNowApprovalTitle")
      : t("confirmDialog.postNowTitle");
  }
  if (confirmAction === "undo") {
    return t("confirmDialog.undoTitle");
  }
  if (confirmAction === "applyCorrection") {
    return t("confirmDialog.applyCorrectionTitle");
  }
  return t(`confirmDialog.${confirmAction}Title`);
}

/** The confirm dialog's tone: red where the act destroys or abandons. */
function confirmDialogVariant(
  confirmAction: ConfirmAction,
): "danger" | "default" {
  return confirmAction === "delete" || confirmAction === "cancel"
    ? "danger"
    : "default";
}

/** What the confirm sentence is built from; see `confirmFacts`. */
interface ConfirmFacts {
  required: boolean;
  workflowConfigured: boolean;
  /** The reader may add the missing workflow. */
  canConfigureApprovals?: boolean;
  hasThreshold: boolean;
  approvalsEnabled: boolean;
  /**
   * Set when the document would be sent to a stage nobody could decide for
   * the person confirming: the sentence says so before the click instead of
   * promising a queue the request would never reach.
   */
  deadEnd?: { reason: string | null; stage: string | null } | null;
}

/** Reversing takes a receipt's goods off stock, sends a move's goods back
 *  where they were, and puts an issue's or a write-off's back on. */
function undoDialogMessage(type: string, t: (key: string) => string): string {
  if (RECEIPT_TYPES.includes(type))
    return t("confirmDialog.undoReceiveMessage");
  if (type === "INT") return t("confirmDialog.undoMoveMessage");
  return t("confirmDialog.undoMessage");
}

/** The refusal to come when nobody can give the approval, worded for whether
 * the reader is the one who can change that. */
function noWorkflowMessage(
  facts: ConfirmFacts,
  t: (key: string) => string,
): string {
  return facts.canConfigureApprovals
    ? t("confirmDialog.confirmMessageNoWorkflowAdmin")
    : t("confirmDialog.confirmMessageNoWorkflow");
}

/** The sentence the confirm dialog asks with, kept here so the page's render
 * stays a render. Each action names the consequence the server's own rules
 * settle, so the message cannot promise an outcome the server overrules.
 *
 * `doc` is structural on purpose: the sentence reads its type, its status and
 * whether another step already posted its movement, and nothing else.
 */
export function confirmDialogMessage(
  confirmAction: ConfirmAction,
  doc: { type: string; status: string; stock_already_applied?: boolean },
  facts: ConfirmFacts,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  // Cancelling a document that holds a reservation gives the reserved stock
  // back, and that is the part worth saying out loud: it is the reason to
  // reach for this on a document stuck at execution. A receipt never
  // reserves — for it the sentence promised a return that never happened.
  if (confirmAction === "cancel" && cancelReleasesStock(doc.type, doc.status)) {
    return t("confirmDialog.cancelReservedMessage");
  }
  if (confirmAction === "postNow") {
    // The one-step action posts the stock. Where the profile demands an
    // approval, the same press only sends it there — say which one this is
    // before the click, not after it.
    if (facts.required) {
      // Nobody can give the approval yet, so the press is refused outright,
      // exactly as the confirm dialog says; promising the queue here was a
      // promise the server disproved.
      if (!facts.workflowConfigured) {
        return noWorkflowMessage(facts, t);
      }
      // Same verdict the confirm dialog reads: the press parks the document
      // either way, and the sentence must not call a dead end "the queue".
      if (facts.deadEnd) {
        const stage = facts.deadEnd.stage ?? "";
        if (facts.deadEnd.reason === "named_approvers_cannot_decide") {
          return t("confirmDialog.postNowMessageDeadEndNamed", { stage });
        }
        if (facts.deadEnd.reason === "only_the_requester_can_decide") {
          return t("confirmDialog.postNowMessageDeadEndOnlyYou", { stage });
        }
        return t("confirmDialog.postNowMessageDeadEndNoApprover", { stage });
      }
      return t("confirmDialog.postNowApprovalMessage");
    }
    // The goods of a document another step already posted left the shelf
    // then; this press only keeps the record. Promising a movement here was
    // the sentence the screen disproved a second later.
    if (doc.stock_already_applied) {
      return t("confirmDialog.postNowRecordOnlyMessage");
    }
    // The rule answers for the type and the value it can weigh; an
    // organization that set a threshold may still be overruled server-side,
    // exactly as the confirm dialog says.
    if (facts.hasThreshold && facts.approvalsEnabled) {
      return t("confirmDialog.postNowMessageConditional");
    }
    return t("confirmDialog.postNowMessage");
  }
  if (confirmAction === "undo") return undoDialogMessage(doc.type, t);
  if (confirmAction === "applyCorrection") {
    return t("confirmDialog.applyCorrectionMessage");
  }
  if (confirmAction === "confirm") {
    if (facts.required) {
      // Confirmation is refused outright while the profile demands an
      // approval nobody can give, so promising a place in the queue here
      // was a promise the next click disproved with a 400.
      if (!facts.workflowConfigured) {
        return noWorkflowMessage(facts, t);
      }
      // The same verdict the parked request would carry, asked before the
      // request exists: confirming parks the document either way, and the
      // sentence must not call a dead end "the approval queue".
      if (facts.deadEnd) {
        const stage = facts.deadEnd.stage ?? "";
        if (facts.deadEnd.reason === "named_approvers_cannot_decide") {
          return t("confirmDialog.confirmMessageDeadEndNamed", { stage });
        }
        if (facts.deadEnd.reason === "only_the_requester_can_decide") {
          return t("confirmDialog.confirmMessageDeadEndOnlyYou", { stage });
        }
        return t("confirmDialog.confirmMessageDeadEndNoApprover", { stage });
      }
      return t("confirmDialog.confirmMessageApproval");
    }
    // The type is not gated, and the value threshold still is server
    // business — but an organization that has configured no threshold has
    // no exception to name, so the sentence does not name one. Nor
    // has one whose approvals module is off: the gate stands down with it,
    // so nothing is sent anywhere and the threshold is inert.
    if (facts.hasThreshold && facts.approvalsEnabled) {
      return t("confirmDialog.confirmMessageConditional");
    }
    return t("confirmDialog.confirmMessage");
  }
  return confirmAction ? t(`confirmDialog.${confirmAction}Message`) : "";
}

function DocumentLoadFailed({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  const { t } = useTranslation("warehouse");
  return (
    <QueryError
      error={error}
      message={t("errors.loadDocumentFailed")}
      onRetry={onRetry}
    />
  );
}

/** The line under the title: the document's kind, unless the title already
 * names it, as a draft's does. */
function headerSubtitle(
  t: Parameters<typeof documentTitle>[0],
  doc: { number: string; type: string; is_opening?: boolean },
): string | undefined {
  const kind =
    documentTitle(t, doc) === doc.number
      ? t(`types.${doc.type}`, { defaultValue: doc.type })
      : undefined;
  const opening = doc.is_opening ? t("openingStock.badge") : undefined;
  return [kind, opening].filter(Boolean).join(" · ") || undefined;
}

/** Sets the document's partner from the metadata grid and says how it went,
 * kept here so the page's render stays a render. An empty choice clears it. */
function changePartner(
  updateDocument: ReturnType<typeof useUpdateDocument>,
  docId: string,
  partnerId: string,
  t: (key: string) => string,
): void {
  updateDocument.mutate(
    { id: docId, data: { partner_id: partnerId || null } },
    {
      onSuccess: () => toast.success(t("toast.updated")),
      onError: (err) =>
        toast.error(extractApiError(err, t("errors.updateFailed"))),
    },
  );
}

/** Asks for approval from a scanning sheet that could not start, then closes
 * it. `mutate`, not an awaited `mutateAsync`: the start-failure screen's
 * button awaits nothing, so the factory's toast is where a refusal is read. */
function requestApprovalFromSheet(
  requestApproval: ReturnType<typeof useRequestDocumentApproval>,
  docId: string,
  t: (key: string) => string,
  close: () => void,
): void {
  requestApproval.mutate(
    { docId },
    {
      onSuccess: () => {
        toast.success(t("toast.approvalRequested"));
        close();
      },
    },
  );
}

/** Whether Undo can still reverse the whole document in one press.
 *
 * Nothing may have restated the document yet — a correction in flight has
 * already changed what is "left to undo", and the server would refuse the
 * whole-document reversal. A failed read of that list is not "no
 * corrections": the button waits rather than offering an action the server
 * may refuse for a reason the screen could not see. */
function offersUndo(
  doc:
    | {
        type: string;
        status: string;
        reversed_by_id?: string | null;
        stock_already_applied?: boolean;
        stock_used_since?: boolean;
        lines?: ReadonlyArray<{
          held_quantity?: number | string | null;
          done_quantity?: number | string | null;
        }>;
      }
    | undefined,
  corrections: { status: string }[] | undefined,
  correctionsFailed: boolean,
): boolean {
  if (!doc || doc.status !== "COMPLETED") return false;
  if (!UNDOABLE_DOCUMENT_TYPES.has(doc.type)) return false;
  // A document that only records another step's movement posted nothing:
  // there is no stock to take back, and the server refuses the undo.
  if (doc.stock_already_applied) return false;
  // Later movements took some of the posted stock off the shelf: a one-press
  // reversal would be refused, so the screen offers a correction instead.
  if (doc.stock_used_since) return false;
  // Goods a receipt held back are on the quarantine shelf, out of the
  // reversal's reach: the server refuses, so the button is not offered.
  if (holdsGoodsBack(doc.lines)) return false;
  if (postedNothing(doc.lines)) return false;
  if (doc.reversed_by_id) return false;
  if (correctionsFailed) return false;
  return !(corrections ?? []).some((c) => c.status !== "CANCELLED");
}

/**
 * The Undo button is not offered for a receipt that held goods back; the page
 * says why where the button would have been.
 */
function UndoRefusedNote({ doc }: { doc: WarehouseDocument }) {
  const { t } = useTranslation("warehouse");
  if (
    doc.status !== "COMPLETED" ||
    !UNDOABLE_DOCUMENT_TYPES.has(doc.type) ||
    doc.reversed_by_id
  ) {
    return null;
  }
  if (doc.stock_used_since) {
    return <p className="text-sm text-on-muted">{t("posted.undoStockUsed")}</p>;
  }
  if (!holdsGoodsBack(doc.lines)) return null;
  return <p className="text-sm text-on-muted">{t("posted.undoHeldGoods")}</p>;
}

/**
 * What a member who may write but not manage cannot do on this document,
 * said in words where the actions are read: the Delete they are not
 * offered on their own draft correction, and the disabled Cancel.
 */
function ManagerOnlyNote({ doc }: { doc: WarehouseDocument }) {
  const { t } = useTranslation("warehouse");
  const canWrite = useCanWrite("warehouse");
  const canManage = useCanManage("warehouse");
  const canDeleteDraft = useCanDeleteDraft({
    number: doc.number,
    createdBy: doc.created_by,
    backorderId: doc.backorder_id,
    createdByModule: doc.created_by_module,
    stockAlreadyApplied: doc.stock_already_applied,
  });
  const userId = useAuthStore((state) => state.user?.id);
  const key = managerOnlyNoteKey(
    doc.type,
    doc.status,
    canDeleteDraft,
    doc.number,
    mayCancelOwnEmptyReceipt(doc, userId),
  );
  if (!canWrite || canManage || !key) return null;
  return <p className="text-sm text-on-muted">{t(key)}</p>;
}

/** The write-offs that disposed of goods a document held in quarantine,
 *  linked back to the document whose hold they settled. */
function DocumentWriteOffsSection({
  writeOffs,
  title,
  formatReason,
  formatDate,
}: {
  writeOffs: DocumentReference[] | undefined;
  title: string;
  formatReason: (code: string) => string;
  formatDate: (dateStr: string | null) => string;
}) {
  const { t } = useTranslation("warehouse");
  if (!writeOffs || writeOffs.length === 0) return null;
  return (
    <Card className="p-4 sm:p-6 space-y-3">
      <h2 className="font-medium text-on">{title}</h2>
      <div className="space-y-2">
        {writeOffs.map((writeOff) => (
          <div
            key={writeOff.id}
            className="flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-border bg-surface-raised px-3 py-2"
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
              <Link
                to={`/warehouse/documents/${writeOff.id}`}
                className="text-xs font-mono font-medium text-on-primary hover:underline shrink-0"
              >
                {documentTitle(t, writeOff)}
              </Link>
              {writeOff.created_at && (
                <span className="text-xs text-on-secondary shrink-0">
                  {formatDate(writeOff.created_at)}
                </span>
              )}
              {writeOff.reason_code && (
                <span className="text-xs text-on-secondary">
                  {formatReason(writeOff.reason_code)}
                </span>
              )}
            </div>
            <DocumentStatusBadge status={writeOff.status} />
          </div>
        ))}
      </div>
    </Card>
  );
}

/** The notes that say why an action is missing or disabled. */
function DocumentStateNotes({ doc }: { doc: WarehouseDocument }) {
  return (
    <>
      <UnsavedCountNotice status={doc.status} />
      <UndoRefusedNote doc={doc} />
      <ManagerOnlyNote doc={doc} />
    </>
  );
}

// Line quantities are counted in the interface language: at most three
// decimals, and the mark a reader of that language writes.
function formatQuantity(value: number): string {
  return formatQuantityLocale(String(value), 3);
}

/**
 * Whether an unfinished scan session holds the document open. An open session
 * owns the lines until it is continued, completed or discarded; the manual
 * form waits for that.
 */
function useOpenScanSession(doc: WarehouseDocument | undefined): boolean {
  const { data: session } = useDocumentScanSession(doc?.id ?? "", {
    enabled:
      !!doc &&
      (doc.status === "CONFIRMED" || doc.status === "PENDING_APPROVAL"),
    confirmedAt: doc?.confirmed_at ?? null,
  });
  return session?.status === "active" || session?.status === "paused";
}

type PageSection =
  | "details"
  | "execution"
  | "lines"
  | "record"
  | "packing"
  | "shipment"
  | "summary";

/** A desktop reads the figures first, then the lines they add up. */
const WIDE_ORDER: readonly PageSection[] = [
  "details",
  "execution",
  "summary",
  "shipment",
  "packing",
  "lines",
];

/** A phone shows the goods right under what they are for; what was noted and
 * what comes after the picking follow them. */
const PHONE_ORDER: readonly PageSection[] = [
  "details",
  "execution",
  "lines",
  "record",
  "packing",
  "shipment",
  "summary",
];

/** The page's middle. Every section keeps its key in both orders, so a phone
 * turned on its side keeps what was typed into it. */
function OrderedSections({
  sections,
}: {
  sections: Record<PageSection, ReactNode>;
}) {
  const isPhone = useMediaQuery(PHONE_QUERY);
  const order = isPhone ? PHONE_ORDER : WIDE_ORDER;
  return order.map((name) => <Fragment key={name}>{sections[name]}</Fragment>);
}

/** The document's facts, and from `md` up its notes and history with them. */
function DetailsCard({
  facts,
  record,
}: {
  facts: ReactNode;
  record: ReactNode;
}) {
  const isPhone = useMediaQuery(PHONE_QUERY);
  return (
    <Card className="p-4 sm:p-6 space-y-3.5 md:space-y-5">
      {facts}
      {!isPhone && record}
    </Card>
  );
}

export default function DocumentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation("warehouse");
  const [editOpen, setEditOpen] = useHashWindow("#edit");
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [pickingOpen, setPickingOpen] = useHashWindow("#pick");
  const [receivingOpen, setReceivingOpen] = useHashWindow("#receive");
  const [notesEditValue, setNotesEditValue] = useState<string | null>(null);

  const updateDocument = useUpdateDocument();

  const {
    data: doc,
    isLoading,
    isError,
    error,
    refetch,
  } = useDocument(id ?? "");
  // Gate the approval fetch on the module being
  // enabled — fetching approval data for an org without the approvals
  // module is wasted round-trips and (worse) creates QueryClient noise
  // that triggers useModules from children components needlessly.
  const { isModuleEnabled } = useModules();
  const requestDocumentApproval = useRequestDocumentApproval();
  const approvalQuery = useDocumentApproval(id, {
    enabled: isModuleEnabled("approvals"),
  });
  const approval = approvalQuery.data;
  // The confirm dialog names the consequence the server's own rule settles —
  // the profile's listed types and threshold, and, when the profile names
  // neither, an active approval workflow for documents. The page asks the
  // server for that answer rather than recomputing the workflow half from the
  // approvals module's list, which would be a second definition of one rule.
  const requirementQuery = useDocumentApprovalRequirement(id, {
    enabled: isModuleEnabled("approvals"),
  });
  const approvalRequirement = requirementQuery.data;
  const approvalUnknown = requirementUnknown(
    isModuleEnabled("approvals"),
    requirementQuery,
  );
  const { data: documentProfile } = useDocumentProfile();
  const status = doc ? workingStatus(doc) : undefined;
  const gate = useApprovalGate(status, approvalRequirement, approval);
  const scanSessionOpen = useOpenScanSession(doc);
  // One read of the three facts the sentence is built from — see
  // `confirmFacts`, kept out of the render so this stays a render.
  const facts = confirmFacts(
    approvalRequirement,
    documentProfile,
    isModuleEnabled("approvals"),
    !!gate.canConfigureApprovals,
  );
  const { data: corrections, isError: correctionsFailed } =
    useDocumentCorrections(doc?.status === "COMPLETED" ? (id ?? "") : "");
  const { fieldProps: pp, partnerRole } = useDocumentPartnerOptions(doc); // the form's picker
  // What the page prints names places by path; the forms keep the record.
  const byPath = useDocumentByPath(doc);
  const setLineTarget = useSetLineTarget();
  const {
    confirmDocument,
    completeDocument,
    postDocumentNow,
    cancelDocument,
    deleteDocument,
    undoDocument,
  } = useDocumentWorkflow();
  const duplicateMutation = useDuplicateDocument();
  // Stable: the header effect below follows what the hook builds on it.
  const openCorrection = useCallback(() => setCorrectionOpen(true), []);

  const {
    confirmAction,
    setConfirmAction,
    handleAction,
    handleApplyCorrection,
    handleComplete,
    handleSessionComplete,
    handleDownloadPdf,
    handleDuplicate,
    isUndoPending,
    door,
    setExecutionOpen,
    isPdfDownloading,
    unitMismatch,
    confirmUnitChoice,
    dismissUnitMismatch,
    receiptExpiry,
  } = useDocumentActions({
    docId: id,
    doc,
    docStatus: status,
    duplicateMutation,
    confirmMutation: confirmDocument,
    postNowMutation: postDocumentNow,
    completeMutation: completeDocument,
    cancelMutation: cancelDocument,
    deleteMutation: deleteDocument,
    undoMutation: undoDocument,
    onOpenCorrection: openCorrection,
  });

  const { setHeader } = useModulePageHeader();

  const decidesHere = asksForADecision(doc, approval);
  const canUndo = offersUndo(doc, corrections, correctionsFailed);

  useEffect(() => {
    if (!doc) return;
    setHeader({
      backTo: "/warehouse",
      title: documentTitle(t, doc),
      subtitle: headerSubtitle(t, doc),
      statusBadge: <DocumentStatusBadge status={doc.status} />,
      actions: (
        <DocumentHeaderActions
          doc={doc}
          isApplyCorrectionPending={
            confirmDocument.isPending || completeDocument.isPending
          }
          isCompletePending={completeDocument.isPending}
          isPostNowPending={postDocumentNow.isPending}
          isPlanned={mayBePlanned(doc.type, doc.scheduled_date, todayIso())}
          decidedOnThePage={decidesHere}
          approvalRequired={facts.required}
          approvalUnknown={approvalUnknown}
          isPdfDownloading={isPdfDownloading}
          // any active (non-terminal) approval request blocks
          // execution — PENDING alone missed IN_PROGRESS requests.
          {...gate}
          onApplyCorrection={handleApplyCorrection}
          onEdit={() => setEditOpen(true)}
          onConfirm={() => setConfirmAction("confirm")}
          onPostNow={() => setConfirmAction("postNow")}
          onCancel={() => setConfirmAction("cancel")}
          onDelete={() => setConfirmAction("delete")}
          onExecute={door.execute}
          onSessionComplete={handleSessionComplete}
          onReturn={() => setReturnOpen(true)}
          onNewCorrection={openCorrection}
          onUndo={() => setConfirmAction("undo")}
          canUndo={canUndo}
          isUndoPending={isUndoPending}
          onDownloadPdf={handleDownloadPdf}
          onStartPicking={() => setPickingOpen(true)}
          onStartReceiving={() => setReceivingOpen(true)}
          onDuplicate={handleDuplicate}
          isDuplicatePending={duplicateMutation.isPending}
          t={t}
        />
      ),
    });
  }, [
    doc,
    t,
    setHeader,
    isPdfDownloading,
    confirmDocument.isPending,
    completeDocument.isPending,
    postDocumentNow.isPending,
    duplicateMutation.isPending,
    facts.required,
    decidesHere,
    approvalUnknown,
    canUndo,
    isUndoPending,
    handleApplyCorrection,
    handleDownloadPdf,
    handleDuplicate,
    handleSessionComplete,
    setConfirmAction,
    setEditOpen,
    setPickingOpen,
    setReceivingOpen,
    door.execute,
    gate,
    openCorrection,
  ]);

  // Open the page's modals from the URL hash (the rejected banner's #edit
  // CTA, a scanned printout's #receive/#pick/#execute) — the effects and
  // their reasons live in the hook, the page stays a render.
  useDocumentDetailHashOpen(
    useLocation().hash,
    doc,
    setEditOpen,
    setReceivingOpen,
    setPickingOpen,
    setExecutionOpen,
  );

  if (isLoading) {
    return (
      <div className="flex justify-center py-20">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
      </div>
    );
  }

  if (isError && !isNotFoundError(error) && !doc) {
    // A network failure is not a deleted document.
    return <DocumentLoadFailed error={error} onRetry={() => void refetch()} />;
  }

  if (!doc) {
    return (
      <RecordNotFound
        title={t("detail.notFound")}
        pageTitle={t("title")}
        backTo="/warehouse"
        backLabel={t("detail.backToList")}
      />
    );
  }

  const isDraft = doc.status === "DRAFT";
  const isConfirmed = status === "CONFIRMED";
  const isCorrection = doc.type === "CORRECTION";
  // Approval actions are only meaningful for documents that can still be
  // approved: COMPLETED/CANCELLED are terminal, and the approval history
  // for those remains visible in the approvals module.
  const showApprovalSlot =
    !isDraft && doc.status !== "COMPLETED" && doc.status !== "CANCELLED";

  const printed = byPath(doc);

  const record = (
    <>
      <DocumentNotes
        doc={printed}
        isDraft={isDraft}
        editValue={notesEditValue}
        onChange={setNotesEditValue}
        onBlur={() => {
          if (notesEditValue === null) return;
          const trimmed = notesEditValue.trim();
          if (trimmed === (doc.notes ?? "")) {
            setNotesEditValue(null);
            return;
          }
          updateDocument.mutate(
            { id: doc.id, data: { notes: trimmed || null } },
            {
              onSuccess: () => {
                setNotesEditValue(null);
                toast.success(t("toast.updated"));
              },
              onError: (err) =>
                toast.error(extractApiError(err, t("errors.updateFailed"))),
            },
          );
        }}
      />
      <DocumentStatusTimeline
        status={doc.status}
        createdAt={doc.created_at}
        confirmedAt={documentConfirmedAt(doc)}
        completedAt={doc.completed_at}
        cancelledAt={doc.cancelled_at ?? null}
        approval={doc.approval}
        statusHistory={doc.status_history}
        createdByName={doc.created_by_name}
        confirmedByName={doc.confirmed_by_name}
        completedByName={doc.completed_by_name}
        cancelledByName={doc.cancelled_by_name}
        formatDate={formatDateTime}
        isCorrection={isCorrection}
      />
    </>
  );

  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="warehouse" />
      <StaleRecordNotice
        error={error}
        message={t("errors.staleDocument")}
        onRetry={() => void refetch()}
      />
      <DocumentStateNotes doc={doc} />
      {approval && approval.status === "REJECTED" && (
        <DocumentApprovalRejectedBanner
          approval={speakingApproval(approval, doc.status)}
          documentId={id ?? ""}
        />
      )}

      <PreparedReceiptPanel
        doc={doc}
        waits={decidesHere}
        sendsForApproval={facts.required}
        onApprove={() => setConfirmAction("confirm")}
        onCorrect={() => setEditOpen(true)}
        onReject={() => setConfirmAction("cancel")}
      />

      {showApprovalSlot && isModuleEnabled("approvals") && (
        <DocumentApprovalCard>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <DocumentApprovalSlot
              docId={doc.id}
              docStatus={doc.status}
              isConfirmed={isConfirmed}
              approvalQuery={approvalQuery}
              requestApproval={requestDocumentApproval}
              t={t}
            />
            {doc.status === "PENDING_APPROVAL" && (
              <Link
                to="/approvals"
                className="inline-flex min-h-6 items-center gap-1 text-xs font-medium text-on-primary hover:underline md:min-h-0"
              >
                <ListChecks size={14} />
                {t("approvalQueueLink")}
              </Link>
            )}
          </div>
          <WaitingForAPrice
            docStatus={doc.status}
            requirement={approvalRequirement}
          />
        </DocumentApprovalCard>
      )}
      <ApprovalRequiredNotice gate={gate} />
      <ApprovalCheckFailed
        isDraft={isDraft}
        unknown={approvalUnknown}
        query={requirementQuery}
      />
      <DocumentPartnerTaxIdWarning
        document={doc}
        partners={pp.partners}
        role={partnerRole}
      />

      {/* The session is open over the document: say so where the reader
          lands, with the two ways out — the same two the scanning sheet
          offers once it is open. A session that finished over a document
          nobody completed gets the completion its summary would have made.
          The query and the kind's branching stay in the notice, so this
          stays a render. */}
      <DocumentScanSessionNotice
        document={doc}
        onResumeReceiving={() => setReceivingOpen(true)}
        onResumePicking={() => setPickingOpen(true)}
        onComplete={handleSessionComplete}
        isCompletePending={completeDocument.isPending}
      />

      {pp.partnersError != null && (
        <InlineQueryError error={pp.partnersError} onRetry={pp.retryPartners} />
      )}

      <OrderedSections
        sections={{
          details: (
            <DetailsCard
              facts={
                <DocumentMetadataGrid
                  doc={printed}
                  isDraft={isDraft}
                  {...pp}
                  onPartnerChange={(partnerId) =>
                    changePartner(updateDocument, doc.id, partnerId, t)
                  }
                  formatDate={formatDate}
                  formatDateTime={formatDateTime}
                  t={t}
                />
              }
              record={record}
            />
          ),
          execution: executionPanelVisible(
            isConfirmed,
            door.panelOpen,
            gate,
            doc.type,
            scanSessionOpen,
          ) && (
            <DocumentExecutionPanel
              document={doc}
              isPending={completeDocument.isPending}
              onCancel={() => setExecutionOpen(false)}
              onSubmit={handleComplete}
            />
          ),
          summary: (
            <DocumentExecutionSection
              document={doc}
              isCorrection={isCorrection}
            />
          ),
          shipment: <DocumentShipmentCard shipment={doc.shipment} />,
          packing: (
            <DocumentPackingStep
              document={doc}
              onComplete={handleSessionComplete}
              isCompletePending={completeDocument.isPending}
            />
          ),
          lines: (
            <DocumentDetailLinesCard
              document={printed}
              formatQuantity={formatQuantity}
              targetChangePending={setLineTarget.isPending}
              onLineTargetChange={(lineId, target) =>
                setLineTarget.mutate({
                  docId: doc.id,
                  lineId,
                  targetLocationId: target,
                })
              }
            />
          ),
          record: (
            <Card className="p-4 space-y-3.5 md:space-y-5">{record}</Card>
          ),
        }}
      />

      <DocumentValueTotals document={doc} />

      {/* Freight, duty and insurance belong in the value of the goods they
          arrived with, and only a receipt can carry them. */}
      {doc.type === "IN" && <DocumentDeliveryCosts documentId={doc.id} />}

      {/* What the document actually did to stock, if anything can have
          happened yet. The lines above say how much was expected and how
          much was done; only the ledger says where it went and out of
          which batch. */}
      <DocumentDetailExtra document={doc} />

      {corrections !== undefined && canCorrectDocument(doc) && (
        <DocumentCorrectionsSection
          corrections={corrections}
          documentType={doc.type}
          correctionsTitle={t("corrections.sectionTitle")}
          correctionsNoneText={t("corrections.none")}
          formatReason={(code) =>
            makeTDynamic(t)(`reasons.correction.codes.${code}`)
          }
          formatDate={formatDateTime}
        />
      )}

      <DocumentWriteOffsSection
        writeOffs={doc.write_offs}
        title={t("writeOffs.sectionTitle")}
        formatReason={(code) => makeTDynamic(t)(`reasons.scrap.codes.${code}`)}
        formatDate={formatDateTime}
      />

      <DocumentDetailModals
        doc={doc}
        editOpen={editOpen}
        onEditClose={() => setEditOpen(false)}
        correctionOpen={correctionOpen}
        onCorrectionClose={() => setCorrectionOpen(false)}
        returnOpen={returnOpen}
        onReturnClose={() => setReturnOpen(false)}
        pickingOpen={pickingOpen}
        onPickingClose={(completed, shipment) => {
          setPickingOpen(false);
          if (completed) handleSessionComplete(shipment);
        }}
        onPickingRequestApproval={() =>
          requestApprovalFromSheet(requestDocumentApproval, doc.id, t, () =>
            setPickingOpen(false),
          )
        }
        receivingOpen={receivingOpen}
        // Leaving the summary completes the document, which books the stock
        // moves — the same step picking ends on.
        onReceivingClose={(completed) => {
          setReceivingOpen(false);
          if (completed) handleSessionComplete();
        }}
        onReceivingRequestApproval={() =>
          requestApprovalFromSheet(requestDocumentApproval, doc.id, t, () =>
            setReceivingOpen(false),
          )
        }
        confirmAction={confirmAction}
        confirmTitle={confirmDialogTitle(confirmAction, t, facts.required)}
        postNowSendsForApproval={facts.required}
        confirmMessage={confirmDialogMessage(confirmAction, doc, facts, t)}
        confirmVariant={confirmDialogVariant(confirmAction)}
        onConfirmAction={handleAction}
        onConfirmCancel={() => setConfirmAction(null)}
        unitMismatch={unitMismatch}
        onUnitMismatchConfirm={confirmUnitChoice}
        onUnitMismatchClose={dismissUnitMismatch}
        receiptExpiry={receiptExpiry}
      />
    </div>
  );
}
