import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { CheckCircle2, ScanLine, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { PHONE_QUERY } from "@/module-sdk";
import type { PageAction } from "@/module-sdk";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { queryKeys } from "@/hooks/queries/keys";
import { useAppMutation } from "@/lib/api/mutationFactory";
import { useCanWrite } from "@/hooks/useCanWrite";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { formatDecimalQty } from "@/utils/formatters";
import { documentsReceivingApi } from "@/modules/warehouse/api/documents_receiving";
import { documentsPickingApi } from "@/modules/warehouse/api/documents_picking";
import type { WarehouseDocument } from "@/modules/warehouse/types";
import { isPackedType } from "@/modules/warehouse/components/packing/DocumentPackingStep";
import {
  useDocumentScanSession,
  type DocumentScanSession,
  type ScanSessionKind,
} from "@/modules/warehouse/hooks/useDocumentScanSession";

export interface ScanSessionDoors {
  /**
   * The document, for four of its facts. Its status: only CONFIRMED and
   * PENDING_APPROVAL can stand a session over them — a session opens on
   * CONFIRMED, and raising an approval request moves that document to the
   * queue without closing the session it was running — so the rest of the
   * states are not asked at all. Its type: a dispatch completes in its
   * Packing step. Its confirmation: a session older than that ran over an
   * earlier version of the document.
   */
  document: Pick<WarehouseDocument, "id" | "status" | "type" | "confirmed_at">;
  /** Opens the receiving sheet; which sheet is the kind's business, not the
   * reader's. */
  onResumeReceiving: () => void;
  onResumePicking: () => void;
  /** Completes the document, which books what a finished session counted.
   * Settles once the server has answered, so a question asked before it can
   * stay open, busy, until the outcome is known. */
  onComplete: () => void | Promise<unknown>;
  isCompletePending: boolean;
}

/** What the document's page says and offers over its scanning session. */
interface ScanSessionState {
  finished: boolean;
  sentence: string;
  /** The way on first; a step the page is waiting for has its role. */
  actions: PageAction[];
  /** The questions the actions ask, drawn by whoever draws the actions. */
  dialogs: ReactNode;
}

/**
 * Says on the document how far an unfinished scanning session got.
 *
 * Closing the sheet pauses the session, so it no longer blocks anything:
 * the notice reports the progress and offers to continue it — whoever
 * presses it takes the session over — or to complete the document with what
 * was scanned. Discarding the scans stays a secondary way out, asked
 * for twice because it cannot be undone.
 *
 * A session that finished over a document nobody completed — its summary
 * left by the back arrow or a closed tab — gets its own sentence: every line
 * reads done and nothing is booked, which the page did not say anywhere.
 *
 * The read lives here so the page stays a render: it hands over the
 * document, the state it is in and the doors, and gets nothing back to
 * branch on. On a phone the buttons are the page's own, in its bar and menu
 * (`useScanSession`), and the notice is the sentence alone.
 */
export function DocumentScanSessionNotice(doors: ScanSessionDoors) {
  const isPhone = useMediaQuery(PHONE_QUERY);
  const state = useScanSession(doors);
  if (!state) return null;
  return (
    <div
      role="status"
      data-testid={
        state.finished
          ? "unbooked-scan-session-notice"
          : "open-scan-session-notice"
      }
      className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-on-warning dark:border-amber-800/60 dark:bg-amber-500/10"
    >
      <div className="flex items-start gap-2">
        {!isPhone && (
          <ScanLine size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
        )}
        <p className="font-medium">{state.sentence}</p>
      </div>
      {!isPhone && state.actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {state.actions.map((action) => (
            <Button
              key={action.id}
              variant={action.variant}
              size="sm"
              isLoading={action.isLoading}
              onClick={action.onSelect}
            >
              {action.icon}
              {action.label}
            </Button>
          ))}
        </div>
      )}
      {/* At every width: an open question outlives the buttons that asked. */}
      {state.dialogs}
    </div>
  );
}

/**
 * The session over a document as the page speaks of it: a sentence, the ways
 * on and the questions they ask first. Null where the reader has nothing to
 * decide about it.
 */
export function useScanSession({
  document,
  onResumeReceiving,
  onResumePicking,
  onComplete,
  isCompletePending,
}: ScanSessionDoors): ScanSessionState | null {
  const { t } = useTranslation("warehouse");
  const isPhone = useMediaQuery(PHONE_QUERY);
  // Every way on asks the reader to act — continue, complete, or discard. A
  // viewer can do none of them, so the page's read-only notice is the whole
  // answer: telling them to complete the dispatch in the Packing step points
  // at buttons the same page hides.
  const canWrite = useCanWrite("warehouse");
  const { id: documentId, status: documentStatus } = document;
  const { data: session } = useDocumentScanSession(documentId, {
    enabled:
      documentStatus === "CONFIRMED" || documentStatus === "PENDING_APPROVAL",
    confirmedAt: document.confirmed_at ?? null,
  });
  const discard = useDiscardScans(documentId, session ?? null);
  const complete = useCompleteWithScans({
    session: session ?? null,
    onComplete,
    isCompletePending,
  });

  if (!canWrite || !session) return null;
  // Only a confirmed document (or one waiting for approval over its session)
  // can stand a session over it. A completed one keeps the last session's
  // cached answer for a while, which is not a door to anything.
  if (documentStatus !== "CONFIRMED" && documentStatus !== "PENDING_APPROVAL")
    return null;
  const onResume =
    session.kind === "receiving" ? onResumeReceiving : onResumePicking;
  const packed = isPackedType(document.type);

  if (session.status === "finished") {
    // Only a confirmed document can be completed from here; one waiting for
    // approval says so in its own card.
    if (documentStatus !== "CONFIRMED") return null;
    // A skipped line still waits for the summary's answer, and completion is
    // refused until it gets one: the way on is back to the summary instead of
    // a finish that cannot happen. A dispatch completes in its Packing step,
    // which carries the shipment as well.
    const answers = session.skippedLines > 0;
    const answer: PageAction = {
      id: "answer-skipped",
      label: t("scanSession.answerSkipped"),
      icon: <ScanLine size={16} />,
      role: "next",
      onSelect: onResume,
    };
    const actions = packed ? [] : [complete.action];
    return {
      finished: true,
      sentence: finishedSentence(t, session.kind, packed, isPhone && !answers),
      actions: answers ? [answer] : actions,
      dialogs: complete.dialog,
    };
  }

  // A paused session's scans are the document's answers: completion books
  // them and writes the rest as a shortage, so finishing needs no second
  // round of reasons. A dispatch still completes in its Packing step, and a
  // session somebody is scanning in is theirs to finish. A skipped line has
  // no answer yet: the summary asks for one, so completion waits for it
  // rather than being offered and refused.
  const canCompleteWithScans =
    session.status === "paused" &&
    documentStatus === "CONFIRMED" &&
    !packed &&
    session.skippedLines === 0;
  const progress = { done: session.doneLines, total: session.totalLines };
  return {
    finished: false,
    sentence: openSentence(t, session.kind, canCompleteWithScans, progress),
    actions: [
      {
        id: "continue-scans",
        label: t("scanSession.continue", progress),
        icon: <ScanLine size={16} />,
        role: "next",
        onSelect: onResume,
      },
      ...(canCompleteWithScans
        ? [
            {
              ...complete.action,
              role: "second" as const,
              variant: "secondary" as const,
            },
          ]
        : []),
      discard.action,
    ],
    dialogs: (
      <>
        {complete.dialog}
        {discard.dialog}
      </>
    ),
  };
}

/** The sentence offers the completion only where the button for it stands. */
function openSentence(
  t: TFunction<"warehouse">,
  kind: ScanSessionKind,
  completes: boolean,
  progress: { done: number; total: number },
): string {
  if (kind === "receiving") {
    return completes
      ? t("scanSession.receiving", progress)
      : t("scanSession.receivingOpen", progress);
  }
  return completes
    ? t("scanSession.picking", progress)
    : t("scanSession.pickingOpen", progress);
}

/** A dispatch points at its Packing step, or, where the step's button is the
 * bar at the bottom of the screen, at what pressing it will do. */
function finishedSentence(
  t: TFunction<"warehouse">,
  kind: ScanSessionKind,
  packed: boolean,
  buttonInBar: boolean,
): string {
  if (kind === "receiving") return t("scanSession.finishedReceiving");
  if (!packed) return t("scanSession.finishedPicking");
  return buttonInBar
    ? t("scanSession.pickedInStock")
    : t("scanSession.finishedPacking", { action: t("scanSession.complete") });
}

/**
 * Discarding goes through the release door, which anyone with access to the
 * document may use; the in-session cancel is the holder's alone. Releasing
 * rolls the session's scans back, so it invalidates what the document says
 * about them — the same key the receiving view clears when it cancels, and
 * the prefix that carries the session's own query. Asked for twice, because
 * it cannot be undone.
 */
function useDiscardScans(
  documentId: string,
  session: DocumentScanSession | null,
): { action: PageAction; dialog: ReactNode } {
  const { t } = useTranslation("warehouse");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const closeSession = useAppMutation<void, void>(
    async () => {
      if (!session) return;
      if (session.kind === "receiving") {
        await documentsReceivingApi.wmsReceivingRelease(documentId, session.id);
      } else {
        await documentsPickingApi.wmsPickingRelease(documentId, session.id);
      }
    },
    (qc) =>
      qc.invalidateQueries({
        queryKey: queryKeys.documents.detail(documentId),
      }),
    { errorFallback: t("scanSession.closeFailed") },
  );
  // Awaited, not fire-and-forget: the dialog stays open on a refusal and
  // shows the sentence, instead of closing on a click that changed nothing.
  const confirm = async () => {
    await closeSession.mutateAsync();
    setOpen(false);
    toast.success(t("scanSession.closed"));
  };
  const others = session?.otherDocuments ?? 0;
  return {
    action: {
      id: "discard-scans",
      label: t("scanSession.close"),
      icon: <X size={16} />,
      variant: "ghostDanger",
      destructive: true,
      onSelect: () => setOpen(true),
    },
    dialog: (
      <ConfirmDialog
        open={open}
        title={t("scanSession.closeTitle")}
        message={
          others > 0
            ? `${t("scanSession.closeMessage")} ${t("scanSession.closeOthers", { count: others })}`
            : t("scanSession.closeMessage")
        }
        confirmLabel={t("scanSession.closeConfirm")}
        variant="danger"
        errorFallback={t("scanSession.closeFailed")}
        onConfirm={confirm}
        onCancel={() => {
          setOpen(false);
          // A refusal says the session is not what the page shows, so it is
          // read again once the reader has had the refusal's sentence.
          if (closeSession.isError) {
            void queryClient.invalidateQueries({
              queryKey: queryKeys.documents.detail(documentId),
            });
          }
        }}
      />
    ),
  };
}

/** How many short lines the question names before it only counts them. */
const SHORT_LINES_NAMED = 5;

/**
 * Completing with what was scanned, asked about first where it records a
 * shortage: a paused session with lines under their quantity, and a receipt
 * that received nothing, which books nothing at all and sends the goods to a
 * backorder or leaves them expected on their order. A stray tap must not
 * decide that. A finished session's summary already asked about each short
 * line.
 */
function useCompleteWithScans({
  session,
  onComplete,
  isCompletePending,
}: {
  session: DocumentScanSession | null;
  onComplete: () => void | Promise<unknown>;
  isCompletePending: boolean;
}): { action: PageAction; dialog: ReactNode } {
  const { t } = useTranslation("warehouse");
  const [open, setOpen] = useState(false);
  const nothingCounted = session?.nothingCounted ?? false;
  const shortLines =
    session && session.status !== "finished" ? session.shortLines : [];
  const asks = nothingCounted || shortLines.length > 0;
  const named = shortLines
    .slice(0, SHORT_LINES_NAMED)
    .map((line) => {
      const missing = formatDecimalQty(line.missing);
      return `${line.name}: ${formatQuantityLocalized(t, missing, line.unit)}`;
    })
    .join("; ");
  const unnamed = shortLines.length - SHORT_LINES_NAMED;
  return {
    action: {
      id: "complete-scans",
      label: t("scanSession.complete"),
      icon: <CheckCircle2 size={16} />,
      role: "next",
      isLoading: isCompletePending,
      onSelect: () => (asks ? setOpen(true) : void onComplete()),
    },
    dialog: (
      <ConfirmDialog
        open={open}
        title={
          nothingCounted
            ? t("scanSession.nothingCountedTitle")
            : t("scanSession.shortageTitle")
        }
        message={
          nothingCounted
            ? t("scanSession.nothingCountedMessage")
            : t("scanSession.shortageMessage", {
                lines: unnamed > 0 ? `${named}; +${unnamed}` : named,
              })
        }
        confirmLabel={t("scanSession.complete")}
        variant="warning"
        onConfirm={async () => {
          await onComplete();
          setOpen(false);
        }}
        onCancel={() => setOpen(false)}
      />
    ),
  };
}
