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
import { DiscardScansDialog } from "@/modules/warehouse/components/DiscardScansDialog";
import { isPackedType } from "@/modules/warehouse/components/packing/DocumentPackingStep";
import {
  useDocumentScanSession,
  type DocumentScanSession,
  type ScanSessionKind,
} from "@/modules/warehouse/hooks/useDocumentScanSession";

export interface ScanSessionDoors {
  /**
   * Status: only CONFIRMED and PENDING_APPROVAL can have a session over them
   * (it opens on CONFIRMED, and an approval request does not close it), so
   * other states are not asked about. Type: a dispatch completes in its Packing
   * step. Confirmation: a session older than that ran over an earlier version
   * of the document.
   */
  document: Pick<WarehouseDocument, "id" | "status" | "type" | "confirmed_at">;
  onResumeReceiving: () => void;
  onResumePicking: () => void;
  /**
   * Completes the document, which books what a finished session counted.
   * Settles once the server has answered, so a question asked before it can
   * stay open, busy, until then.
   */
  onComplete: () => void | Promise<unknown>;
  isCompletePending: boolean;
}

interface ScanSessionState {
  finished: boolean;
  sentence: string;
  /** The way on first; the step the page is waiting for has a role. */
  actions: PageAction[];
  /** The questions the actions ask, drawn by whoever draws the actions. */
  dialogs: ReactNode;
}

/**
 * Says on the document how far an unfinished scanning session got.
 *
 * Closing the sheet pauses the session, so it blocks nothing: the notice offers
 * to continue it (whoever presses takes it over) or to complete the document
 * with what was scanned. Discarding is a secondary way out, asked for twice
 * because it cannot be undone.
 *
 * A session finished over a document nobody completed (its summary left by the
 * back arrow or a closed tab) has its own sentence: every line reads done and
 * nothing is booked.
 *
 * A reader who may not write gets the sentence alone, naming who holds the
 * session: every way on is a write.
 *
 * On a phone the buttons are the page's own, in its bar and menu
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

/** Null where the reader has nothing to decide about the session. */
export function useScanSession({
  document,
  onResumeReceiving,
  onResumePicking,
  onComplete,
  isCompletePending,
}: ScanSessionDoors): ScanSessionState | null {
  const { t } = useTranslation("warehouse");
  const isPhone = useMediaQuery(PHONE_QUERY);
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

  if (!session) return null;
  // The query keeps the last session's cached answer for a while after the
  // document completes, and that opens nothing.
  if (documentStatus !== "CONFIRMED" && documentStatus !== "PENDING_APPROVAL")
    return null;
  if (!canWrite) return forReader(t, session, documentStatus);
  const onResume =
    session.kind === "receiving" ? onResumeReceiving : onResumePicking;
  const packed = isPackedType(document.type);

  if (session.status === "finished") {
    // One waiting for approval cannot be completed from here and says so in its
    // own card.
    if (documentStatus !== "CONFIRMED") return null;
    // Completion is refused until the summary answers every skipped line, so
    // the way on leads back there. A dispatch completes in its Packing step,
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

  // A paused session's scans are the document's answers: completion books them
  // and writes the rest as a shortage. Not offered for a dispatch, which
  // completes in its Packing step, for a session somebody is scanning in, or
  // while a skipped line has no answer, as it would be refused.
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

/**
 * What a reader who may not write is told: how far the scan got and who holds
 * it, with no sentence pointing at a button their page does not have.
 */
function forReader(
  t: TFunction<"warehouse">,
  session: DocumentScanSession,
  documentStatus: WarehouseDocument["status"],
): ScanSessionState | null {
  const finished = session.status === "finished";
  if (finished && documentStatus !== "CONFIRMED") return null;
  const receiving = session.kind === "receiving";
  const values = {
    done: session.doneLines,
    total: session.totalLines,
    owner: session.assigned_to_name ?? "—",
  };
  let sentence: string;
  if (finished) {
    sentence = receiving
      ? t("scanSession.finishedReceiving")
      : t("scanSession.finishedPicking");
  } else {
    sentence = receiving
      ? t("scanSession.receivingHeld", values)
      : t("scanSession.pickingHeld", values);
  }
  return { finished, sentence, actions: [], dialogs: null };
}

/** Mentions completion only where the button for it stands. */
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

/**
 * A dispatch points at its Packing step or, where that step's button is the bar
 * at the bottom of the screen, at what pressing it will do.
 */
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
 * Discards through the release door, open to anyone with access to the
 * document; the in-session cancel is the holder's alone. Releasing rolls the
 * scans back, so it invalidates the document's key, the prefix that also
 * carries the session's own query.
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
  // Awaited: on a refusal the dialog stays open and shows the sentence.
  const confirm = async () => {
    await closeSession.mutateAsync();
    setOpen(false);
    toast.success(t("scanSession.closed"));
  };
  return {
    action: {
      id: "discard-scans",
      label: t("scanSession.close"),
      icon: <X size={16} />,
      variant: "ghostDanger",
      destructive: true,
      onSelect: () => setOpen(true),
    },
    dialog: open && session && (
      <DiscardScansDialog
        documentId={documentId}
        sessionId={session.id}
        onConfirm={confirm}
        onCancel={() => {
          setOpen(false);
          // A refusal means the session is not what the page shows, so read it
          // again once the reader has seen why.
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

/** The question names this many short lines and counts the rest. */
const SHORT_LINES_NAMED = 5;

/**
 * Asks first where completing records a shortage: a paused session with lines
 * under their quantity, or a receipt that received nothing, which books nothing
 * and sends the goods to a backorder or leaves them expected on their order. A
 * finished session's summary already asked about each short line.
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
