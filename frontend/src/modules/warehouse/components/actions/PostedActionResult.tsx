import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useBackToScreen } from "@/module-sdk";
import { useTranslation } from "react-i18next";
import {
  CircleCheck,
  CircleMinus,
  Hourglass,
  Printer,
  RotateCcw,
} from "lucide-react";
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

export type PostedAction = "receive" | "issue" | "writeOff" | "move";

interface PostedActionResultProps {
  /** The document the one-step post answered with. */
  document: WarehouseDocument;
  action: PostedAction;
  /**
   * How many lines the person entered; a dispatch from a zone may come back
   * split over shelves, which is not what they counted.
   */
  lineCount?: number;
  /** The caller's own sentence under the outcome (an order's state). */
  details?: ReactNode;
  /** The caller's own buttons beside Print (labels, a packing slip). */
  extraActions?: ReactNode;
  /** The receiving area the goods stand in, when they wait there for putaway. */
  waitingIn?: string | null;
  /**
   * Called when the document's number is followed: a sheet that covers that
   * very document closes, so the page under it shows.
   */
  onDocumentLinkClick?: () => void;
  onAnother: () => void;
  /** The role the screen knows the document's partner by, when it does. */
  partnerRole?: PartnerRole | null;
}

function headline(
  t: (key: string, options?: Record<string, unknown>) => string,
  action: PostedAction,
  pending: boolean,
  count: number,
  undone: boolean,
  nothingReceived: boolean,
): string {
  if (pending) return t("posted.pendingTitle");
  if (nothingReceived) return t("posted.receive.nothingTitle");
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

function outcome(
  t: (key: string, options?: Record<string, unknown>) => string,
  action: PostedAction,
  pending: boolean,
  undone: boolean,
  waitingIn: string | null,
  held: "all" | "part" | null,
  nothingReceived: boolean,
): string {
  if (pending) return t("posted.pendingBody");
  if (nothingReceived) return t("posted.receive.nothingBody");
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

/** What Undo will do, said before the press. */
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

/**
 * Whether Undo is offered, and why not: held goods, used stock or nothing
 * posted to take back.
 */
function undoState(document: WarehouseDocument, undoable: boolean) {
  const heldBack = undoable && holdsGoodsBack(document.lines);
  const stockUsed = undoable && document.stock_used_since === true;
  const canUndo =
    undoable && !heldBack && !stockUsed && !postedNothing(document.lines);
  return { heldBack, stockUsed, canUndo };
}

function PostedIcon({
  undone,
  pending,
  nothingReceived,
}: {
  undone: boolean;
  pending: boolean;
  nothingReceived: boolean;
}) {
  const shared = { size: 24, "aria-hidden": true } as const;
  if (undone) {
    return (
      <RotateCcw {...shared} className="mt-0.5 shrink-0 text-on-secondary" />
    );
  }
  if (pending) {
    return (
      <Hourglass {...shared} className="mt-0.5 shrink-0 text-on-warning" />
    );
  }
  if (nothingReceived) {
    return (
      <CircleMinus {...shared} className="mt-0.5 shrink-0 text-on-secondary" />
    );
  }
  return (
    <CircleCheck {...shared} className="mt-0.5 shrink-0 text-success-600" />
  );
}

/**
 * The answer once a one-screen action is posted: what moved, the linked
 * document, Print, and Undo with a sentence on what it does. A document stopped
 * for approval says that the stock moves when it is approved, and offers no
 * undo: nothing is posted yet.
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
  // A write-off is booked on the issue screen but is not an issue, so its
  // answer names it as a write-off.
  const action =
    requested === "issue" && document.type === "SCRAP" ? "writeOff" : requested;
  const pending = document.status === "PENDING_APPROVAL";
  const count = lineCount ?? document.lines?.length ?? 0;
  const undoable =
    !pending && !reversal && UNDOABLE_DOCUMENT_TYPES.has(document.type);
  const { heldBack, stockUsed, canUndo } = undoState(document, undoable);
  // Once the reversal is posted the heading and the sentence tell the undo, so
  // they do not contradict each other. An undo waiting for approval has moved
  // nothing yet, so the posting still stands as told.
  const undone = reversal !== null && reversal.status !== "PENDING_APPROVAL";
  const nothingReceived =
    action === "receive" && !pending && postedNothing(document.lines);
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
        <PostedIcon
          undone={undone}
          pending={pending}
          nothingReceived={nothingReceived}
        />
        <div className="min-w-0 space-y-1">
          <h2 className="text-sm md:text-lg font-semibold text-on">
            {headline(t, action, pending, count, undone, nothingReceived)}
          </h2>
          <p className="text-sm text-on-secondary">
            {outcome(
              t,
              action,
              pending,
              undone,
              waitingIn,
              heldShare(document.lines),
              nothingReceived,
            )}{" "}
            {t("posted.documentIs")} {number}.
          </p>
          {/* A sentence about the order's state describes the posting and is
              untrue once a reversal exists. */}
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
            ? t("toast.undoPendingApproval")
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
