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
import { PageActions, type PageAction } from "@/module-sdk";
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

// Both paths end in the same stock movement, so the names carry the difference:
// the inline panel takes the document type's verb, the WMS session is prefixed
// "Scan" (see the i18n labels). A scrap writes goods off; nothing is picked for
// anybody.
export function executeLabelKeyFor(docType: string) {
  if (docType === "IN" || docType === "INTERNAL_IN")
    return "warehouse:actions.executeReceive";
  if (docType === "SCRAP") return "warehouse:actions.executeScrap";
  return "warehouse:actions.executePick";
}

/**
 * The one-step verb for a draft, in the warehouse's words. A type with no verb
 * of its own gets the neutral label, not another type's. A document that only
 * records what another step moved (a recipe's internal issue whose goods the
 * picking session took) posts no stock, so its label says a record is being
 * kept.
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

// Mirrors the API's `is_return_eligible`: a receipt goes back to the supplier
// as a delivery, a delivery comes back as a receipt.
const RETURNABLE_TYPES = new Set(["IN", "OUT", "INT"]);

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A document's own actions carry the same three icons in every state. */
function applyCorrectionAction(
  t: Translate,
  disabled: boolean,
  onSelect: () => void,
): PageAction {
  return {
    id: "apply-correction",
    label: t("warehouse:actions.applyCorrection"),
    icon: <Check size={14} />,
    role: "next",
    disabled,
    onSelect,
  };
}

function cancelAction(label: string, onSelect: () => void): PageAction {
  return {
    id: "cancel",
    label,
    icon: <XCircle size={14} />,
    variant: "outline",
    destructive: true,
    onSelect,
  };
}

function deleteAction(t: Translate, onSelect: () => void): PageAction {
  return {
    id: "delete",
    label: t("warehouse:actions.delete"),
    icon: <Trash2 size={14} />,
    variant: "ghostDanger",
    destructive: true,
    onSelect,
  };
}

interface DraftActionsProps {
  isCorrection: boolean;
  isNumbered: boolean;
  canManage: boolean;
  canDeleteDraft: boolean;
  docType: string;
  stockAlreadyApplied?: boolean;
  decidedOnThePage?: boolean;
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
  t: Translate;
}

/**
 * What a draft offers. The one-step verb is the step that is due; "Confirm"
 * (`warehouse:actions.plan`) stays in the menu for a future-dated document and
 * for an issue to be picked first.
 */
function draftActions({
  isCorrection,
  isNumbered,
  canManage,
  canDeleteDraft,
  docType,
  stockAlreadyApplied,
  decidedOnThePage,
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
}: DraftActionsProps): PageAction[] {
  const cancel =
    canManage && (!isCorrection || isNumbered)
      ? [cancelAction(t("warehouse:actions.cancelDocument"), onCancel)]
      : [];
  const remove = canDeleteDraft ? [deleteAction(t, onDelete)] : [];
  if (isCorrection) {
    return [
      applyCorrectionAction(
        t,
        isApplyCorrectionPending || isCompletePending,
        onApplyCorrection,
      ),
      ...cancel,
      ...remove,
    ];
  }
  const edit: PageAction = {
    id: "edit",
    label: t("warehouse:actions.edit"),
    icon: <Pencil size={14} />,
    role: "second",
    variant: "ghost",
    onSelect: onEdit,
  };
  return [
    ...(decidedOnThePage ? [] : [edit]),
    {
      id: "post-now",
      label: approvalRequired
        ? t("warehouse:actions.sendForApproval")
        : t(postNowLabelKeyFor(docType, stockAlreadyApplied)),
      icon: approvalRequired ? <Send size={14} /> : <PackageCheck size={14} />,
      // Whether this press posts or only asks for approval is not known, so it
      // is offered as neither and is not the step that is due.
      role: approvalUnknown || decidedOnThePage ? undefined : "next",
      variant: decidedOnThePage ? "outline" : undefined,
      disabled: approvalUnknown || isPostNowPending || isCompletePending,
      onSelect: onPostNow,
    },
    ...(decidedOnThePage ? [] : cancel),
    ...remove,
  ];
}

interface ConfirmedActionsProps {
  docType: string;
  blocked: boolean;
  executionHint: string | undefined;
  /** An open scan session keeps the manual form closed until it is resolved. */
  scanSessionOpen?: boolean;
  canStartReceiving: boolean;
  canStartPicking: boolean;
  pickingDone?: boolean;
  onStartReceiving?: () => void;
  onStartPicking?: () => void;
  onExecute: () => void;
  t: Translate;
}

/**
 * The ways to carry out a confirmed document. The scanning walk leads at every
 * width, as it is how the warehouse does the work; the typed panel stands
 * beside it. What waits for an approval is not due, so it has no place in the
 * bar.
 */
function confirmedActions({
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
}: ConfirmedActionsProps): PageAction[] {
  if (pickingDone) return [];
  // The page says how an open session goes on; on a phone a second door to the
  // same walk would only repeat it.
  const walk = {
    role: blocked ? undefined : ("next" as const),
    only: scanSessionOpen ? ("wide" as const) : undefined,
    disabled: blocked,
    description: executionHint,
  };
  const walks: PageAction[] = [];
  if (canStartReceiving && onStartReceiving) {
    walks.push({
      ...walk,
      id: "start-receiving",
      label: t("warehouse:receiving.start_receiving"),
      icon: <ArrowDownToLine size={14} />,
      onSelect: onStartReceiving,
    });
  }
  if (canStartPicking && onStartPicking) {
    walks.push({
      ...walk,
      id: "start-picking",
      label: t("warehouse:picking.start_picking"),
      icon: <PackageSearch size={14} />,
      onSelect: onStartPicking,
    });
  }
  const scanLeads = walks.length > 0;
  // A scan session owns the document until it is continued, completed or
  // discarded; the manual form would book over the same lines.
  const manualBlocked = blocked || Boolean(scanSessionOpen);
  const dueAs = scanLeads ? "second" : "next";
  return [
    ...walks,
    {
      id: "execute",
      label: t(executeLabelKeyFor(docType)),
      icon: <Check size={14} />,
      variant: scanLeads ? "outline" : "primary",
      role: manualBlocked ? undefined : dueAs,
      disabled: manualBlocked,
      description:
        blocked || !scanSessionOpen
          ? executionHint
          : t("warehouse:actions.scanSessionActiveHint"),
      onSelect: onExecute,
    },
  ];
}

/**
 * Undo is offered on a posted receipt, issue or move while the page says the
 * stock is still there to take back. The type list is the backend's: a
 * correction or a stock take is corrected, not undone.
 */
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

/**
 * A return is offered where the server takes one, unless Undo already put
 * everything back. The server refuses one for a record-only document, which
 * moved no stock itself.
 */
function offersReturn(
  docType: string,
  isReversed: boolean | undefined,
  stockAlreadyApplied: boolean | undefined,
): boolean {
  return RETURNABLE_TYPES.has(docType) && !isReversed && !stockAlreadyApplied;
}

/**
 * Cancelling is what releases a confirmed document's hold, so it is offered on
 * a confirmed or parked document.
 */
function cancelOffersItself(
  isCorrection: boolean,
  isConfirmed: boolean,
  docStatus: string,
): boolean {
  return !isCorrection && (isConfirmed || docStatus === "PENDING_APPROVAL");
}

/**
 * The i18n key of what a member who may write but not manage cannot do here:
 * discard somebody else's draft, or cancel a document only managers may cancel.
 * Null where nothing is kept from them. The page prints it because a phone
 * never shows the disabled button's title.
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
  t: Translate;
}

/**
 * Cancel on a confirmed or parked document. It releases reserved stock, so it
 * is a manager's act, except an empty receipt, which holds neither stock nor
 * work: the member who started it may discard it. The API applies the same
 * rule.
 */
function cancelInPlace({
  canManage,
  canWrite,
  isOwnEmptyReceipt,
  managerOnlyHint,
  onCancel,
  t,
}: CancelInPlaceProps): PageAction[] {
  const cancel = cancelAction(t("warehouse:actions.cancelDocument"), onCancel);
  if (canManage || (canWrite && isOwnEmptyReceipt)) return [cancel];
  if (!canWrite) return [];
  // Say that this role lacks the right: the reader is the one holding the stuck
  // document. A phone's menu leaves it out, as the page says it in words there.
  return [
    { ...cancel, disabled: true, description: managerOnlyHint, only: "wide" },
  ];
}

interface CompletedActionsProps {
  docType: string;
  docStatus: string;
  stockAlreadyApplied?: boolean;
  isReversed?: boolean;
  isItselfACorrection?: boolean;
  canUndo?: boolean;
  isUndoPending?: boolean;
  onUndo?: () => void;
  onNewCorrection?: () => void;
  onReturn: () => void;
  t: Translate;
}

function completedActions({
  docType,
  docStatus,
  stockAlreadyApplied,
  isReversed,
  isItselfACorrection,
  canUndo,
  isUndoPending,
  onUndo,
  onNewCorrection,
  onReturn,
  t,
}: CompletedActionsProps): PageAction[] {
  if (isItselfACorrection) return [];
  const actions: PageAction[] = [];
  if (offersUndo(docType, docStatus, canUndo, onUndo)) {
    actions.push({
      id: "undo",
      label: t(undoLabelKey(docType)),
      icon: <Undo2 size={14} />,
      variant: "outline",
      disabled: isUndoPending,
      onSelect: onUndo,
    });
  }
  if (
    onNewCorrection &&
    canCorrectDocument({
      status: docStatus,
      type: docType,
      stock_already_applied: stockAlreadyApplied,
    })
  ) {
    actions.push({
      id: "correct",
      label: t("warehouse:corrections.new"),
      icon: <RotateCcw size={14} />,
      variant: "outline",
      onSelect: onNewCorrection,
    });
  }
  if (
    docStatus === "COMPLETED" &&
    offersReturn(docType, isReversed, stockAlreadyApplied)
  ) {
    actions.push({
      id: "return",
      label: t("warehouse:returns.new"),
      icon: <CornerDownLeft size={14} />,
      variant: "outline",
      onSelect: onReturn,
    });
  }
  return actions;
}

interface CopyActionsProps {
  /** A draft and a cancelled document have no PDF. */
  isPrintable: boolean;
  isPdfDownloading: boolean;
  isDuplicatePending: boolean;
  onDownloadPdf: () => void;
  onDuplicate?: () => void;
  t: Translate;
}

function copyActions({
  isPrintable,
  isPdfDownloading,
  isDuplicatePending,
  onDownloadPdf,
  onDuplicate,
  t,
}: CopyActionsProps): PageAction[] {
  const actions: PageAction[] = [];
  if (isPrintable) {
    actions.push({
      id: "pdf",
      label: isPdfDownloading
        ? t("warehouse:actions.generatingPdf")
        : t("warehouse:actions.downloadPdf"),
      icon: <Download size={14} />,
      variant: "outline",
      disabled: isPdfDownloading,
      onSelect: onDownloadPdf,
    });
  }
  if (onDuplicate) {
    actions.push({
      id: "duplicate",
      label: t("warehouse:actions.duplicate"),
      icon: <Copy size={14} />,
      variant: "ghost",
      disabled: isDuplicatePending,
      onSelect: onDuplicate,
    });
  }
  return actions;
}

interface DocumentActionButtonsProps {
  isDraft: boolean;
  isConfirmed: boolean;
  docStatus: string;
  docType: string;
  /** A document with an issued number cannot be deleted. */
  number?: string;
  /** The member who wrote the document may delete their own draft. */
  createdBy?: string;
  /**
   * An empty receipt this member started (`mayCancelOwnEmptyReceipt`): they may
   * cancel it without the right to manage documents.
   */
  isOwnEmptyReceipt?: boolean;
  /** The document this draft continues, when the application raised it. */
  backorderId?: string | null;
  /** The module that created this document through its API, if any. */
  createdByModule?: string | null;
  /**
   * The document only records a movement another step made: its draft action
   * moves no stock, and the button says so.
   */
  stockAlreadyApplied?: boolean;
  /** Who asked for the goods, when the document is somebody's request. */
  requestedBy?: string | null;
  /**
   * The page itself asks for the decision on this draft (approve, correct or
   * reject), so the row leads with none of them.
   */
  decidedOnThePage?: boolean;
  isApplyCorrectionPending: boolean;
  isCompletePending: boolean;
  isPostNowPending?: boolean;
  isPdfDownloading: boolean;
  canStartPicking: boolean;
  canStartReceiving: boolean;
  /**
   * Picking has ended and the Pack step carries on: no way of picking is
   * offered.
   */
  pickingDone?: boolean;
  /**
   * An open scan session keeps the manual form closed until it is continued,
   * completed or discarded.
   */
  scanSessionOpen?: boolean;
  isDuplicatePending?: boolean;
  /** The draft may be planned instead of posted now: see `mayBePlanned`. */
  isPlanned?: boolean;
  /**
   * The profile requires an approval: the one-step action asks for it instead
   * of posting.
   */
  approvalRequired?: boolean;
  /**
   * The server could not say whether an approval is required: a draft offers
   * neither posting nor planning until it has.
   */
  approvalUnknown?: boolean;
  /**
   * An approval request is PENDING: execution is disabled until it is resolved,
   * as the backend refuses it anyway.
   */
  hasPendingApproval?: boolean;
  /** Approval is required, none is open or granted: only requesting it is accepted. */
  approvalRequiredNoRequest?: boolean;
  /** No approval workflow is active either, so a request cannot be raised. */
  approvalWorkflowMissing?: boolean;
  /**
   * A posted receipt, issue or move whose stock is still there to take back.
   */
  canUndo?: boolean;
  /** Undo already put everything back, so there is nothing left to return. */
  isReversed?: boolean;
  /** A correction is not corrected, returned or undone: its original is. */
  isItselfACorrection?: boolean;
  isUndoPending?: boolean;
  onApplyCorrection: () => void;
  onEdit: () => void;
  onConfirm: () => void;
  onPostNow: () => void;
  onCancel: () => void;
  onDelete: () => void;
  onExecute: () => void;
  onReturn: () => void;
  onNewCorrection?: () => void;
  onUndo?: () => void;
  onDownloadPdf: () => void;
  onStartPicking?: () => void;
  onStartReceiving?: () => void;
  onDuplicate?: () => void;
  /**
   * Actions beside the document's own: the scan session's, the pick list, an
   * enabled module's. A session's step comes before the document's own.
   */
  others?: PageAction[];
  t: Translate;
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
  requestedBy,
  decidedOnThePage,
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
  isItselfACorrection,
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
  others = [],
  t,
}: DocumentActionButtonsProps) {
  const isCorrection = docType === "CORRECTION";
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
  // A correction whose first completion failed stays CONFIRMED; the apply
  // button lets the user retry.
  const showCorrectionApply =
    isCorrection && (isDraft || docStatus === "CONFIRMED");
  const canWrite = useCanWrite("warehouse");
  // The API checks warehouse:manage, and a member may also discard the
  // hand-typed draft they wrote; a backorder, a module's draft or a record of
  // stock already applied stays a manager's. Gated on permissions, not role
  // names, so a custom role gets what the API accepts (backend/AGENTS.md §7).
  const canManage = useCanManage("warehouse");
  const canDeleteDraft = useCanDeleteDraft({
    number,
    createdBy,
    backorderId,
    createdByModule,
    stockAlreadyApplied,
    requestedBy,
  });
  const isNumbered = isNumberedDocument({ number });
  // Offered past the draft too: a document stuck at execution holds the stock
  // it reserved until it is cancelled.
  const canCancelInPlace = cancelOffersItself(
    isCorrection,
    isConfirmed,
    docStatus,
  );

  const actions: PageAction[] = [];
  if (canWrite && showCorrectionApply && !isDraft) {
    actions.push(
      applyCorrectionAction(
        t,
        isApplyCorrectionPending || isCompletePending,
        onApplyCorrection,
      ),
    );
    // A CONFIRMED correction can be stuck (its item left the catalog);
    // cancelling, which the backend allows, is the way out.
    if (canManage) {
      actions.push(cancelAction(t("warehouse:actions.cancel"), onCancel));
    }
  }
  if (canWrite && isDraft) {
    actions.push(
      ...draftActions({
        isCorrection,
        isNumbered,
        canManage,
        canDeleteDraft,
        docType,
        stockAlreadyApplied,
        decidedOnThePage,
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
      }),
    );
  }
  if (canWrite && isConfirmed && !isCorrection) {
    actions.push(
      ...confirmedActions({
        pickingDone,
        scanSessionOpen,
        docType,
        blocked,
        executionHint,
        canStartReceiving,
        canStartPicking,
        onStartReceiving,
        onStartPicking,
        onExecute,
        t,
      }),
    );
  }
  if (canCancelInPlace) {
    actions.push(
      ...cancelInPlace({
        canManage,
        canWrite,
        isOwnEmptyReceipt,
        managerOnlyHint: t(cancelNeedsManagerKey(docType, docStatus)),
        onCancel,
        t,
      }),
    );
  }
  if (canWrite) {
    actions.push(
      ...completedActions({
        docType,
        docStatus,
        stockAlreadyApplied,
        isReversed,
        isItselfACorrection,
        canUndo,
        isUndoPending,
        onUndo,
        onNewCorrection,
        onReturn,
        t,
      }),
    );
  }
  actions.push(
    ...copyActions({
      isPrintable: isConfirmed || docStatus === "COMPLETED",
      isPdfDownloading,
      isDuplicatePending,
      onDownloadPdf,
      onDuplicate: canWrite && !isCorrection ? onDuplicate : undefined,
      t,
    }),
  );
  if (canWrite && isDraft && !isCorrection && isPlanned && !approvalUnknown) {
    actions.push({
      id: "plan",
      label: t("warehouse:actions.plan"),
      icon: <CalendarClock size={15} />,
      folded: true,
      onSelect: onConfirm,
    });
  }
  // One step is due at a time, and the scan session's goes first.
  const own = others.some((action) => action.role)
    ? actions.map((action) => ({ ...action, role: undefined }))
    : actions;
  return <PageActions actions={[...own, ...others]} />;
}
