import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useBackToScreen } from "@/module-sdk";
import { useTranslation } from "react-i18next";
import { CircleCheck, Hourglass, Printer, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { extractApiError } from "@/lib/errors";
import { useUndoDocument } from "@/modules/warehouse/hooks/useDocuments";
import { downloadDocumentPdf } from "@/modules/warehouse/lib/downloadDocumentPdf";
import { DocumentPartnerTaxIdWarning } from "@/modules/warehouse/components/PartnerTaxIdWarning";
import type { PartnerRole } from "@/hooks/partnerRoles";
import {
  UNDOABLE_DOCUMENT_TYPES,
  holdsGoodsBack,
  postedNothing,
  undoLabelKey,
  type WarehouseDocument,
} from "@/modules/warehouse/types";

/** The action the screen performed, which decides the words. */
export type PostedAction = "receive" | "issue" | "writeOff" | "move";

interface PostedActionResultProps {
  /** The document the one-step post answered with. */
  document: WarehouseDocument;
  action: PostedAction;
  /** How many lines the person entered; a dispatch from a zone may come
   * back split over shelves, which is not what they counted. */
  lineCount?: number;
  /** A sentence of the caller's own under the outcome (an order's state). */
  details?: ReactNode;
  /** Buttons of the caller's own beside Print (labels, a packing slip). */
  extraActions?: ReactNode;
  /** The receiving area the goods stand in, when they wait there for putaway. */
  waitingIn?: string | null;
  /** A tap on the document's number, besides following the link: a sheet
   * that covers that very document closes, so the page under it is what
   * shows. */
  onDocumentLinkClick?: () => void;
  /** Start the same action again on an empty screen. */
  onAnother: () => void;
  /** The role the screen knows the document's partner by, when it does. */
  partnerRole?: PartnerRole | null;
}

/** The headline: what moved, that it waits for an approval, or that it was undone. */
function headline(
  t: (key: string, options?: Record<string, unknown>) => string,
  action: PostedAction,
  pending: boolean,
  count: number,
  undone: boolean,
): string {
  if (pending) return t("posted.pendingTitle");
  switch (action) {
    case "receive":
      return undone
        ? t("posted.receive.undoneTitle")
        : t("posted.receive.title", { count });
    case "issue":
      return undone
        ? t("posted.issue.undoneTitle")
        : t("posted.issue.title", { count });
    case "writeOff":
      return undone
        ? t("posted.writeOff.undoneTitle")
        : t("posted.writeOff.title", { count });
    default:
      return undone
        ? t("posted.move.undoneTitle")
        : t("posted.move.title", { count });
  }
}

/** How much of a receipt was set aside in quarantine rather than stocked. */
function heldShare(
  lines: WarehouseDocument["lines"] | undefined,
): "all" | "part" | null {
  if (!holdsGoodsBack(lines)) return null;
  const all = (lines ?? []).every(
    (line) => Number(line.held_quantity ?? 0) >= Number(line.done_quantity),
  );
  return all ? "all" : "part";
}

/** The sentence about a receipt: where its goods are now. */
function receiptOutcome(
  t: (key: string, options?: Record<string, unknown>) => string,
  waitingIn: string | null,
  held: "all" | "part" | null,
): string {
  if (held === "all") return t("posted.receive.bodyHeldAll");
  const stocked = waitingIn
    ? t("posted.receive.bodyWaiting", { location: waitingIn })
    : t("posted.receive.body");
  return held ? `${stocked} ${t("posted.receive.heldPart")}` : stocked;
}

/** What happened to the stock, in a sentence that names the document. */
function outcome(
  t: (key: string, options?: Record<string, unknown>) => string,
  action: PostedAction,
  pending: boolean,
  undone: boolean,
  waitingIn: string | null,
  held: "all" | "part" | null,
): string {
  if (pending) return t("posted.pendingBody");
  if (undone) return t("posted.undoneBody");
  switch (action) {
    case "receive":
      return receiptOutcome(t, waitingIn, held);
    case "issue":
      return t("posted.issue.body");
    case "writeOff":
      return t("posted.writeOff.body");
    default:
      return t("posted.move.body");
  }
}

/** What Undo will do, said before the press rather than after it. */
function undoHint(
  t: (key: string, options?: Record<string, unknown>) => string,
  type: string,
  number: string,
): string {
  if (type === "INT") return t("posted.undoHintMove", { number });
  if (type === "IN" || type === "INTERNAL_IN") {
    return t("posted.undoHintReceive", { number });
  }
  return t("posted.undoHintIssue", { number });
}

/** The word the primary button wears for this action. */
function another(
  t: (key: string, options?: Record<string, unknown>) => string,
  action: PostedAction,
): string {
  switch (action) {
    case "receive":
      return t("posted.receive.another");
    case "issue":
      return t("posted.issue.another");
    case "writeOff":
      return t("posted.writeOff.another");
    default:
      return t("posted.move.another");
  }
}

/** Whether Undo is offered, and why it is not: held goods, used stock or
 *  nothing posted to take back. */
function undoState(document: WarehouseDocument, undoable: boolean) {
  const heldBack = undoable && holdsGoodsBack(document.lines);
  const stockUsed = undoable && document.stock_used_since === true;
  const canUndo =
    undoable && !heldBack && !stockUsed && !postedNothing(document.lines);
  return { heldBack, stockUsed, canUndo };
}

/**
 * The answer of a one-screen action once the document is posted: what moved,
 * the document the office got (linked), Print, and Undo with the sentence
 * that says what undoing does. A document an approval stops says that the
 * stock moves when it is approved instead, and offers no undo — there is
 * nothing posted to reverse yet.
 */
export function PostedActionResult({
  document,
  action: requested,
  lineCount,
  details,
  extraActions,
  waitingIn = null,
  onDocumentLinkClick,
  onAnother,
  partnerRole,
}: PostedActionResultProps) {
  const { t } = useTranslation(["warehouse", "common"]);
  const backToStart = useBackToScreen("/warehouse/todo");
  const undo = useUndoDocument();
  const [reversal, setReversal] = useState<WarehouseDocument | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  // A write-off is booked on the issue screen, but it is not an issue: its
  // answer names what was done instead of the goods having been "issued".
  const action =
    requested === "issue" && document.type === "SCRAP" ? "writeOff" : requested;
  const pending = document.status === "PENDING_APPROVAL";
  const count = lineCount ?? document.lines?.length ?? 0;
  const undoable =
    !pending && !reversal && UNDOABLE_DOCUMENT_TYPES.has(document.type);
  const { heldBack, stockUsed, canUndo } = undoState(document, undoable);
  // Once the reversal is posted the heading and the sentence under it tell
  // the undo: "Issued 1 line — the goods have left stock" above "Undone"
  // said two opposite things. An undo waiting for approval has moved
  // nothing yet, so the posting still stands as told.
  const undone = reversal !== null && reversal.status !== "PENDING_APPROVAL";
  const number = (
    <Link
      to={`/warehouse/documents/${document.id}`}
      onClick={onDocumentLinkClick}
      className="font-semibold text-on-primary hover:underline"
    >
      {document.number}
    </Link>
  );

  const runUndo = () => {
    setUndoError(null);
    undo.mutate(document.id, {
      onSuccess: (answer) => setReversal(answer),
      onError: (error) =>
        setUndoError(extractApiError(error, t("errors.undoFailed"))),
    });
  };

  return (
    <Card className="space-y-4 p-4 md:p-6" aria-live="polite">
      <div className="flex items-start gap-3">
        {undone ? (
          <RotateCcw
            size={24}
            aria-hidden="true"
            className="mt-0.5 shrink-0 text-on-secondary"
          />
        ) : pending ? (
          <Hourglass
            size={24}
            aria-hidden="true"
            className="mt-0.5 shrink-0 text-on-warning"
          />
        ) : (
          <CircleCheck
            size={24}
            aria-hidden="true"
            className="mt-0.5 shrink-0 text-success-600"
          />
        )}
        <div className="min-w-0 space-y-1">
          <h2 className="text-lg font-semibold text-on">
            {headline(t, action, pending, count, undone)}
          </h2>
          <p className="text-sm text-on-secondary">
            {outcome(
              t,
              action,
              pending,
              undone,
              waitingIn,
              heldShare(document.lines),
            )}{" "}
            {t("posted.documentIs")} {number}.
          </p>
          {/* The reversal owns the story once it exists: a sentence about the
              order's state was true at posting time and is not any more. */}
          {details && !reversal && (
            <div className="text-sm text-on-secondary">{details}</div>
          )}
        </div>
      </div>

      <DocumentPartnerTaxIdWarning document={document} role={partnerRole} />

      {reversal && (
        <p
          role="status"
          className="rounded-lg bg-success-50 px-3 py-2 text-sm text-on-success"
        >
          {reversal.status === "PENDING_APPROVAL"
            ? t("toast.undoPendingApproval", { number: reversal.number ?? "" })
            : t("toast.undone", { number: reversal.number ?? "" })}{" "}
          <Link
            to={`/warehouse/documents/${reversal.id}`}
            className="font-semibold underline"
          >
            {t("actions.viewReversal")}
          </Link>
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button onClick={onAnother}>{another(t, action)}</Button>
        <Button variant="outline" onClick={backToStart}>
          {t("posted.backToStart")}
        </Button>
        <Button
          variant="outline"
          leftIcon={<Printer size={16} />}
          disabled={printing}
          onClick={() => void downloadDocumentPdf(document, t, setPrinting)}
        >
          {t("posted.print", { number: document.number })}
        </Button>
        {extraActions}
      </div>

      {heldBack && (
        <p className="border-t border-border pt-4 text-sm text-on-muted">
          {t("posted.undoHeldGoods")}
        </p>
      )}

      {stockUsed && (
        <p className="border-t border-border pt-4 text-sm text-on-muted">
          {t("posted.undoStockUsed")}
        </p>
      )}

      {canUndo && (
        <div className="space-y-2 border-t border-border pt-4">
          <Button
            variant="outline"
            leftIcon={<RotateCcw size={16} />}
            disabled={undo.isPending}
            aria-describedby="posted-undo-hint"
            onClick={runUndo}
          >
            {t(undoLabelKey(document.type))}
          </Button>
          <p id="posted-undo-hint" className="text-sm text-on-muted">
            {undoHint(t, document.type, document.number)}
          </p>
          {undoError && (
            <p role="alert" className="text-sm text-on-danger">
              {undoError}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}
