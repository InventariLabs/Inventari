import {
  Pencil,
  Check,
  XCircle,
  Trash2,
  CornerDownLeft,
  Download,
  PackageSearch,
  Copy,
  ArrowDownToLine,
  CalendarClock,
  Send,
  PackageCheck,
  Undo2,
  RotateCcw,
} from "lucide-react";
import {
  executionBlocked,
  executionHintKey,
} from "@/modules/warehouse/components/documentApprovalGate";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/Button";
import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { useHasPermission } from "@/hooks/useHasPermission";
import {
  canCorrectDocument,
  cancelReleasesStock,
  UNDOABLE_DOCUMENT_TYPES,
  undoLabelKey,
} from "@/modules/warehouse/types";
import { useCanDeleteDraft } from "@/modules/warehouse/hooks/useCanDeleteDraft";
import { isNumberedDocument } from "@/modules/warehouse/lib/documentTitle";

// Both paths end in the same stock movement, so the names have to carry
// what differs: the inline panel takes the document type's verb, the WMS
// session is prefixed "Scan" (see the labels in i18n). A scrap is executed by
// writing the goods off; nothing is picked for anybody.
export function executeLabelKeyFor(docType: string) {
  if (docType === "IN" || docType === "INTERNAL_IN")
    return "warehouse:actions.executeReceive";
  if (docType === "SCRAP") return "warehouse:actions.executeScrap";
  return "warehouse:actions.executePick";
}

/**
 * The one-step verb for a draft: what the action does to the stock, in the
 * warehouse's own words. A type with no verb of its own posts under the
 * neutral label rather than borrowing another type's.
 *
 * A document that only records what another step already moved (a recipe's
 * internal issue, whose goods the picking session took) posts no stock, so
 * neither "Remove from stock" nor any other movement verb is true of it:
 * the label says that this is the record being kept.
 */
function postNowLabelKeyFor(docType: string, stockAlreadyApplied = false) {
  if (stockAlreadyApplied) return "warehouse:actions.postNowRecordOnly";
  switch (docType) {
    case "IN":
    case "INTERNAL_IN":
      return "warehouse:actions.postNowReceive";
    case "OUT":
      return "warehouse:actions.postNowIssue";
    case "INT":
      return "warehouse:actions.postNowMove";
    case "INTERNAL_OUT":
      return "warehouse:actions.postNowConsume";
    case "SCRAP":
      return "warehouse:actions.postNowScrap";
    case "ADJUSTMENT":
      return "warehouse:actions.postNowAdjust";
    default:
      return "warehouse:actions.postNowDefault";
  }
}

// The types the API returns (`is_return_eligible`): a receipt goes back to
// the supplier as a delivery, a delivery comes back as a receipt.
const RETURNABLE_TYPES = new Set(["IN", "OUT", "INT"]);

interface PlanMenuProps {
  canWrite: boolean;
  isDraft: boolean;
  isCorrection: boolean;
  isPlanned: boolean;
  approvalUnknown?: boolean;
  onConfirm: () => void;
  t: (key: string, options?: Record<string, unknown>) => string;
}

/**
 * The menu holding the plan step of a draft. It closes the action row: between
 * two buttons it read as belonging to the one before it.
 */
function PlanMenu({
  canWrite,
  isDraft,
  isCorrection,
  isPlanned,
  approvalUnknown,
  onConfirm,
  t,
}: PlanMenuProps) {
  if (!canWrite || !isDraft || isCorrection || !isPlanned || approvalUnknown)
    return null;
  return (
    <ActionMenu
      label={t("warehouse:actions.moreActions")}
      actions={[
        {
          id: "plan",
          label: t("warehouse:actions.plan"),
          icon: <CalendarClock size={15} />,
          onSelect: onConfirm,
        },
      ]}
    />
  );
}

interface DraftActionsProps {
  isCorrection: boolean;
  isNumbered: boolean;
  canManage: boolean;
  canDeleteDraft: boolean;
  docType: string;
  stockAlreadyApplied?: boolean;
  approvalRequired: boolean;
  approvalUnknown?: boolean;
  isPostNowPending: boolean;
  isCompletePending: boolean;
  isApplyCorrectionPending: boolean;
  onApplyCorrection: () => void;
  onEdit: () => void;
  onPostNow: () => void;
  onCancel: () => void;
  onDelete: () => void;
  t: (key: string, options?: Record<string, unknown>) => string;
}

/**
 * What a draft offers. The one-step verb is the primary action; the old
 * confirm step survives as "Confirm" (`warehouse:actions.plan`) in the menu
 * that closes the row, for a future-dated document, where a plan is the
 * point, and for an issue to be picked first.
 */
function DraftActions({
  isCorrection,
  isNumbered,
  canManage,
  canDeleteDraft,
  docType,
  stockAlreadyApplied,
  approvalRequired,
  approvalUnknown,
  isPostNowPending,
  isCompletePending,
  isApplyCorrectionPending,
  onApplyCorrection,
  onEdit,
  onPostNow,
  onCancel,
  onDelete,
  t,
}: DraftActionsProps) {
  if (isCorrection) {
    return (
      <>
        <Button
          size="sm"
          leftIcon={<Check size={14} />}
          onClick={onApplyCorrection}
          disabled={isApplyCorrectionPending || isCompletePending}
        >
          {t("warehouse:actions.applyCorrection")}
        </Button>
        {canManage && isNumbered && (
          <Button
            variant="outline"
            size="sm"
            leftIcon={<XCircle size={14} />}
            onClick={onCancel}
          >
            {t("warehouse:actions.cancelDocument")}
          </Button>
        )}
        {canDeleteDraft && (
          <Button
            variant="ghostDanger"
            size="sm"
            leftIcon={<Trash2 size={14} />}
            onClick={onDelete}
          >
            {t("warehouse:actions.delete")}
          </Button>
        )}
      </>
    );
  }
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        leftIcon={<Pencil size={14} />}
        onClick={onEdit}
      >
        {t("warehouse:actions.edit")}
      </Button>
      <Button
        size="sm"
        leftIcon={
          approvalRequired ? <Send size={14} /> : <PackageCheck size={14} />
        }
        onClick={onPostNow}
        // Whether this press posts or only asks for approval is not known,
        // so it cannot be offered as either.
        disabled={approvalUnknown || isPostNowPending || isCompletePending}
      >
        {approvalRequired
          ? t("warehouse:actions.sendForApproval")
          : t(postNowLabelKeyFor(docType, stockAlreadyApplied))}
      </Button>
      {canManage && (
        <Button
          variant="outline"
          size="sm"
          leftIcon={<XCircle size={14} />}
          onClick={onCancel}
        >
          {t("warehouse:actions.cancelDocument")}
        </Button>
      )}
      {canDeleteDraft && (
        <Button
          variant="ghostDanger"
          size="sm"
          leftIcon={<Trash2 size={14} />}
          onClick={onDelete}
        >
          {t("warehouse:actions.delete")}
        </Button>
      )}
    </>
  );
}

interface ConfirmedActionsProps {
  docType: string;
  blocked: boolean;
  executionHint: string | undefined;
  /** A scan session is open: the manual form waits until it is resolved. */
  scanSessionOpen?: boolean;
  canStartReceiving: boolean;
  canStartPicking: boolean;
  pickingDone?: boolean;
  onStartReceiving?: () => void;
  onStartPicking?: () => void;
  onExecute: () => void;
  t: (key: string, options?: Record<string, unknown>) => string;
}

/**
 * The ways to carry out a confirmed document: the walk that scans and the
 * typed panel. The walk leads at every width — it is how the warehouse does
 * the work — and the typed panel stands beside it.
 */
function ConfirmedActions({
  docType,
  blocked,
  executionHint,
  scanSessionOpen,
  canStartReceiving,
  canStartPicking,
  pickingDone,
  onStartReceiving,
  onStartPicking,
  onExecute,
  t,
}: ConfirmedActionsProps) {
  if (pickingDone) return null;
  const scanLeads =
    (canStartPicking && !!onStartPicking) ||
    (canStartReceiving && !!onStartReceiving);
  const scanVariant = "primary";
  // A scan session owns the document until it is continued, completed or
  // discarded; the manual form beside it would book over the same lines.
  const manualBlocked = blocked || Boolean(scanSessionOpen);
  const manualHint =
    blocked || !scanSessionOpen
      ? executionHint
      : t("warehouse:actions.scanSessionActiveHint");
  return (
    <>
      {canStartReceiving && onStartReceiving && (
        <span title={executionHint}>
          <Button
            variant={scanVariant}
            size="sm"
            leftIcon={<ArrowDownToLine size={14} />}
            onClick={onStartReceiving}
            disabled={blocked}
          >
            {t("warehouse:receiving.start_receiving")}
          </Button>
        </span>
      )}
      {canStartPicking && onStartPicking && (
        <span title={executionHint}>
          <Button
            variant={scanVariant}
            size="sm"
            leftIcon={<PackageSearch size={14} />}
            onClick={onStartPicking}
            disabled={blocked}
          >
            {t("warehouse:picking.start_picking")}
          </Button>
        </span>
      )}
      <span title={manualHint}>
        <Button
          variant={scanLeads ? "outline" : "primary"}
          size="sm"
          leftIcon={<Check size={14} />}
          onClick={onExecute}
          disabled={manualBlocked}
        >
          {t(executeLabelKeyFor(docType))}
        </Button>
      </span>
    </>
  );
}

/** Whether the row offers Undo: a posted receipt, issue or move, when the
 * page says the stock is still there to take back. The type check is the
 * backend's own list — a correction or a stock take is corrected, not undone. */
function offersUndo(
  docType: string,
  docStatus: string,
  canUndo: boolean | undefined,
  onUndo: (() => void) | undefined,
): boolean {
  return (
    docStatus === "COMPLETED" &&
    !!canUndo &&
    UNDOABLE_DOCUMENT_TYPES.has(docType) &&
    !!onUndo
  );
}

/** The way to fix a completed document's quantity, kept out of the row's own
 * render so the frozen complexity baseline does not grow. */
function NewCorrectionButton({
  canWrite,
  docStatus,
  docType,
  stockAlreadyApplied,
  onNewCorrection,
  t,
}: {
  canWrite: boolean;
  docStatus: string;
  docType: string;
  stockAlreadyApplied?: boolean;
  onNewCorrection?: () => void;
  t: (key: string, options?: Record<string, unknown>) => string;
}) {
  if (!canWrite || !onNewCorrection) return null;
  if (
    !canCorrectDocument({
      status: docStatus,
      type: docType,
      stock_already_applied: stockAlreadyApplied,
    })
  ) {
    return null;
  }
  return (
    <Button
      variant="outline"
      size="sm"
      leftIcon={<RotateCcw size={14} />}
      onClick={onNewCorrection}
    >
      {t("warehouse:corrections.new")}
    </Button>
  );
}

/** Whether the row offers a return: a document the server takes one of, and
 * not one Undo has already put back in full, which has nothing left to send.
 * A record-only document moved no stock itself, so the server refuses its
 * return and the row does not offer one. */
function offersReturn(
  docType: string,
  isReversed: boolean | undefined,
  stockAlreadyApplied: boolean | undefined,
): boolean {
  return RETURNABLE_TYPES.has(docType) && !isReversed && !stockAlreadyApplied;
}

/** Cancelling is what releases a confirmed document's hold, so it stays
 * offered on a confirmed or parked document to whoever manages documents. */
function cancelOffersItself(
  isCorrection: boolean,
  isConfirmed: boolean,
  docStatus: string,
): boolean {
  return !isCorrection && (isConfirmed || docStatus === "PENDING_APPROVAL");
}

/**
 * What a member who may write but not manage is told they cannot do here,
 * as an i18n key: discard somebody else's draft (its author or a manager
 * deletes it), or cancel a document the Cancel button offers to managers
 * alone. Null where nothing on the document is kept from them. The disabled
 * Cancel explains itself in a title, which a phone never shows, so the page
 * says it in words as well.
 */
export function managerOnlyNoteKey(
  docType: string,
  docStatus: string,
  canDeleteDraft: boolean,
  number?: string,
  canCancelOwnEmptyReceipt = false,
): string | null {
  if (docStatus === "DRAFT" && isNumberedDocument({ number }))
    return "warehouse:actions.numberedDraftCannotBeDeleted";
  const isCorrection = docType === "CORRECTION";
  if (isCorrection && docStatus === "DRAFT" && !canDeleteDraft)
    return "warehouse:actions.deleteNeedsManager";
  if (
    cancelOffersItself(isCorrection, docStatus === "CONFIRMED", docStatus) &&
    !canCancelOwnEmptyReceipt
  )
    return cancelNeedsManagerKey(docType, docStatus);
  return null;
}

/** Only a document that holds stock has any to give back by cancelling. */
function cancelNeedsManagerKey(docType: string, docStatus: string) {
  return cancelReleasesStock(docType, docStatus)
    ? "warehouse:actions.cancelNeedsManager"
    : "warehouse:actions.cancelNeedsManagerNothingHeld";
}

interface CancelInPlaceProps {
  canManage: boolean;
  canWrite: boolean;
  isOwnEmptyReceipt?: boolean;
  managerOnlyHint: string;
  onCancel: () => void;
  t: (key: string, options?: Record<string, unknown>) => string;
}

/**
 * Cancel on a confirmed or parked document. Cancelling releases what the
 * document reserved, so it is a manager's act — except an empty receipt, which
 * holds neither stock nor work: the member who started it may discard it. The
 * API applies the same rule.
 */
function CancelInPlace({
  canManage,
  canWrite,
  isOwnEmptyReceipt,
  managerOnlyHint,
  onCancel,
  t,
}: CancelInPlaceProps) {
  if (canManage || (canWrite && isOwnEmptyReceipt)) {
    return (
      <Button
        variant="outline"
        size="sm"
        leftIcon={<XCircle size={14} />}
        onClick={onCancel}
      >
        {t("warehouse:actions.cancelDocument")}
      </Button>
    );
  }
  if (!canWrite) return null;
  // Not a right this role holds, and saying so beats saying nothing: the
  // person reading this is the one holding the stuck document.
  return (
    <span title={managerOnlyHint}>
      <Button
        variant="outline"
        size="sm"
        leftIcon={<XCircle size={14} />}
        disabled
      >
        {t("warehouse:actions.cancelDocument")}
      </Button>
    </span>
  );
}

interface DocumentActionButtonsProps {
  isDraft: boolean;
  isConfirmed: boolean;
  docStatus: string;
  docType: string;
  /** The document's number: one already issued cannot be deleted. */
  number?: string;
  /** The member who wrote the document: they may delete their own draft. */
  createdBy?: string;
  /** An empty receipt this member started (`mayCancelOwnEmptyReceipt`): they
   * may cancel it without the right to manage documents. */
  isOwnEmptyReceipt?: boolean;
  /** The document this draft continues, when the application raised it. */
  backorderId?: string | null;
  /** The module that created this document through its API, when one owns it. */
  createdByModule?: string | null;
  /** The document only records a movement another step already made: its
   * draft action keeps the record and moves no stock, and the button says
   * so instead of offering one of the stock verbs. */
  stockAlreadyApplied?: boolean;
  isApplyCorrectionPending: boolean;
  isCompletePending: boolean;
  isPostNowPending?: boolean;
  isPdfDownloading: boolean;
  canStartPicking: boolean;
  canStartReceiving: boolean;
  /** Picking has ended and the Pack step carries the document on: the row
   * offers no way of picking it. */
  pickingDone?: boolean;
  /** An open scan session holds the document: its manual form stays closed
   * until the session is continued, completed or discarded. */
  scanSessionOpen?: boolean;
  isDuplicatePending?: boolean;
  /** The draft may be planned instead of posted now: see `mayBePlanned`. */
  isPlanned?: boolean;
  /** The profile requires an approval for this document: the one-step
   * action sends it there instead of posting it. */
  approvalRequired?: boolean;
  /** The server could not say whether an approval is required: a draft
   * offers neither posting nor planning until it has. */
  approvalUnknown?: boolean;
  /** True when an approval request is PENDING — execution actions are
   * disabled until the request is resolved (the backend blocks
   * completion/picking anyway; this prevents a dead-end form). */
  hasPendingApproval?: boolean;
  /** Approval is required, none is open or granted: only requesting it is accepted. */
  approvalRequiredNoRequest?: boolean;
  /** ...and no approval workflow is active, so a request cannot be raised either. */
  approvalWorkflowMissing?: boolean;
  /** A posted receipt, issue or move whose stock is still there to take
   * back: the page offers Undo beside Return. */
  canUndo?: boolean;
  /** Undo has already put everything back: a return would have nothing left
   * to send, so none is offered. */
  isReversed?: boolean;
  isUndoPending?: boolean;
  onApplyCorrection: () => void;
  onEdit: () => void;
  onConfirm: () => void;
  onPostNow: () => void;
  onCancel: () => void;
  onDelete: () => void;
  onExecute: () => void;
  onReturn: () => void;
  /** Open the correction form from the action row a completed document shows. */
  onNewCorrection?: () => void;
  onUndo?: () => void;
  onDownloadPdf: () => void;
  onStartPicking?: () => void;
  onStartReceiving?: () => void;
  onDuplicate?: () => void;
  t: (key: string, options?: Record<string, unknown>) => string;
}

export function DocumentActionButtons({
  isDraft,
  isConfirmed,
  docStatus,
  docType,
  number,
  createdBy,
  isOwnEmptyReceipt,
  backorderId,
  createdByModule,
  stockAlreadyApplied,
  isApplyCorrectionPending,
  isCompletePending,
  isPostNowPending = false,
  isPdfDownloading,
  canStartPicking,
  canStartReceiving,
  pickingDone,
  scanSessionOpen,
  isDuplicatePending = false,
  isPlanned = false,
  approvalRequired = false,
  approvalUnknown,
  hasPendingApproval = false,
  approvalRequiredNoRequest,
  approvalWorkflowMissing,
  canUndo,
  isReversed,
  isUndoPending,
  onApplyCorrection,
  onEdit,
  onConfirm,
  onPostNow,
  onCancel,
  onDelete,
  onExecute,
  onReturn,
  onNewCorrection,
  onUndo,
  onDownloadPdf,
  onStartPicking,
  onStartReceiving,
  onDuplicate,
  t,
}: DocumentActionButtonsProps) {
  const isCorrection = docType === "CORRECTION";
  const isCompleted = docStatus === "COMPLETED";
  // Execution the server would refuse says why instead of failing at the
  // last click.
  const canConfigureApprovals = useHasPermission("approvals:configure");
  const gate = {
    hasPendingApproval,
    approvalRequiredNoRequest: !!approvalRequiredNoRequest,
    approvalWorkflowMissing: !!approvalWorkflowMissing,
    canConfigureApprovals,
  };
  const blocked = executionBlocked(gate);
  const hintKey = executionHintKey(gate);
  const executionHint = hintKey ? t(hintKey) : undefined;
  const canReturn = offersReturn(docType, isReversed, stockAlreadyApplied);
  // a correction whose first completion failed stays CONFIRMED —
  // keep the apply button available so the user can retry completion.
  const showCorrectionApply =
    isCorrection && (isDraft || docStatus === "CONFIRMED");
  const canWrite = useCanWrite("warehouse");
  // Cancel and delete: the API checks warehouse:manage, and a member may
  // also discard the hand-typed draft they wrote. A backorder, a module's
  // draft or a record of stock already applied stays a manager's to remove.
  // The screen asks for the same rights, not the role names, so a custom
  // role holding the key is offered what the API accepts (backend/AGENTS.md
  // §7, "gate on a permission, never on a role name").
  const canManage = useCanManage("warehouse");
  const canDeleteDraft = useCanDeleteDraft({
    number,
    createdBy,
    backorderId,
    createdByModule,
    stockAlreadyApplied,
  });
  const isNumbered = isNumberedDocument({ number });
  // Cancelling a document that has already been confirmed is what releases
  // the stock it reserved, and the API does it for anyone holding
  // warehouse:manage. The screen offered it on a draft only, so a document
  // stuck at execution went on holding a whole shelf with no way out of it
  // for any role — the warehouse's only move was to dispatch what it could
  // and file the rest as a shortage of goods that never left.
  const canCancelInPlace = cancelOffersItself(
    isCorrection,
    isConfirmed,
    docStatus,
  );

  return (
    <div className="flex gap-2 flex-wrap">
      {canWrite && showCorrectionApply && !isDraft && (
        <>
          <Button
            size="sm"
            leftIcon={<Check size={14} />}
            onClick={onApplyCorrection}
            disabled={isApplyCorrectionPending || isCompletePending}
          >
            {t("warehouse:actions.applyCorrection")}
          </Button>
          {/* a stuck CONFIRMED correction (item removed from the
              catalog) can be cancelled — the backend allows cancelling
              CONFIRMED documents, so expose the escape hatch in the UI. */}
          {canManage && (
            <Button
              variant="outline"
              size="sm"
              leftIcon={<XCircle size={14} />}
              onClick={onCancel}
            >
              {t("warehouse:actions.cancel")}
            </Button>
          )}
        </>
      )}
      {canWrite && isDraft && (
        <DraftActions
          isCorrection={isCorrection}
          isNumbered={isNumbered}
          canManage={canManage}
          canDeleteDraft={canDeleteDraft}
          docType={docType}
          stockAlreadyApplied={stockAlreadyApplied}
          approvalRequired={approvalRequired}
          approvalUnknown={approvalUnknown}
          isPostNowPending={isPostNowPending}
          isCompletePending={isCompletePending}
          isApplyCorrectionPending={isApplyCorrectionPending}
          onApplyCorrection={onApplyCorrection}
          onEdit={onEdit}
          onPostNow={onPostNow}
          onCancel={onCancel}
          onDelete={onDelete}
          t={t}
        />
      )}
      {canWrite && isConfirmed && docType !== "CORRECTION" && (
        <ConfirmedActions
          pickingDone={pickingDone}
          scanSessionOpen={scanSessionOpen}
          docType={docType}
          blocked={blocked}
          executionHint={executionHint}
          canStartReceiving={canStartReceiving}
          canStartPicking={canStartPicking}
          onStartReceiving={onStartReceiving}
          onStartPicking={onStartPicking}
          onExecute={onExecute}
          t={t}
        />
      )}
      {canCancelInPlace && (
        <CancelInPlace
          canManage={canManage}
          canWrite={canWrite}
          isOwnEmptyReceipt={isOwnEmptyReceipt}
          managerOnlyHint={t(cancelNeedsManagerKey(docType, docStatus))}
          onCancel={onCancel}
          t={t}
        />
      )}
      {canWrite && offersUndo(docType, docStatus, canUndo, onUndo) && (
        <Button
          variant="outline"
          size="sm"
          leftIcon={<Undo2 size={14} />}
          onClick={onUndo}
          disabled={isUndoPending}
        >
          {t(undoLabelKey(docType))}
        </Button>
      )}
      <NewCorrectionButton
        canWrite={canWrite}
        docStatus={docStatus}
        docType={docType}
        stockAlreadyApplied={stockAlreadyApplied}
        onNewCorrection={onNewCorrection}
        t={t}
      />
      {canWrite && isCompleted && canReturn && (
        <Button
          variant="outline"
          size="sm"
          leftIcon={<CornerDownLeft size={14} />}
          onClick={onReturn}
        >
          {t("warehouse:returns.new")}
        </Button>
      )}
      {(isConfirmed || isCompleted) && (
        <Button
          variant="outline"
          size="sm"
          leftIcon={<Download size={14} />}
          onClick={onDownloadPdf}
          disabled={isPdfDownloading}
        >
          {isPdfDownloading
            ? t("warehouse:actions.generatingPdf")
            : t("warehouse:actions.downloadPdf")}
        </Button>
      )}
      {canWrite && onDuplicate && !isCorrection && (
        <Button
          variant="ghost"
          size="sm"
          leftIcon={<Copy size={14} />}
          onClick={onDuplicate}
          disabled={isDuplicatePending}
        >
          {t("warehouse:actions.duplicate")}
        </Button>
      )}
      <PlanMenu
        canWrite={canWrite}
        isDraft={isDraft}
        isCorrection={isCorrection}
        isPlanned={isPlanned}
        approvalUnknown={approvalUnknown}
        onConfirm={onConfirm}
        t={t}
      />
    </div>
  );
}
