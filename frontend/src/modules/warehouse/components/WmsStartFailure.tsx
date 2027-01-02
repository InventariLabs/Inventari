import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { AlertTriangle, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, type ButtonProps } from "@/components/ui/Button";
import LoadingSpinner from "@/components/LoadingSpinner";
import { Sheet, SheetBody } from "@/components/ui/Sheet";
import { queryKeys } from "@/hooks/queries/keys";
import { documentsApi } from "@/modules/warehouse/api/documents";
import { DiscardScansDialog } from "@/modules/warehouse/components/DiscardScansDialog";
import { useDocumentScanSession } from "@/modules/warehouse/hooks/useDocumentScanSession";

export interface WmsStartFailureProps {
  message: string;
  dialogLabel: string;
  closeLabel: string;
  onClose: () => void;
  /** Omitted when retrying cannot work: a refusal only repeats itself. */
  retry?: { label: string; onRetry: () => void };
  requestApproval?: { label: string; onRequest: () => void };
  /**
   * The ways out when someone else's session holds the document, the holder
   * named in both labels: taking over keeps the scans already made; releasing
   * goes through the release door and discards them, and its label says so.
   * Without them the document waits for a holder who walked away. When `own` is
   * set the session is the reader's own: `onTakeOver` continues it and
   * `onRelease` discards its scans, and is called once the reader has seen
   * what that discards and confirmed it.
   */
  heldSession?: {
    id: string;
    /** A document of the held session. */
    documentId: string;
    owner: string;
    own?: boolean;
    /** The documents the reader asked to start, where that was several. */
    selected?: string[];
    onTakeOver: () => void | Promise<void>;
    onRelease: () => Promise<unknown>;
  };
  /** A refusal is not a malfunction, and the icon should not say it is. */
  refused?: boolean;
}

/**
 * The look of a small button that grows with its label: a holder's name makes a
 * label long enough to wrap, which a button of a fixed height spills.
 */
const GROWS: Pick<ButtonProps, "size" | "className"> = {
  size: "contentSm",
  className: "min-h-control-sm py-1.5 md:min-h-8",
};

/**
 * Which documents the held session covers, and which of the asked-for ones it
 * leaves out: continuing it opens the former and none of the latter.
 */
function HeldDocuments({
  documentId,
  selected = [],
}: {
  documentId: string;
  selected?: string[];
}) {
  const { t } = useTranslation("warehouse");
  const {
    data: session,
    isLoading,
    isError,
  } = useDocumentScanSession(documentId);
  const covered = session?.deliveries ?? [];
  const leftOut = useQueries({
    queries: (session ? selected : [])
      .filter((id) => !covered.some((d) => d.documentId === id))
      .map((id) => ({
        queryKey: queryKeys.documents.detail(id),
        queryFn: () => documentsApi.getById(id),
      })),
  });
  const names = (numbers: (string | null | undefined)[]) =>
    numbers.filter(Boolean).join(", ");
  if (isLoading) return <LoadingSpinner />;
  // A list with a document missing from it would read as the whole answer.
  if (isError || leftOut.some((query) => query.isError)) {
    return (
      <p className="max-w-sm text-sm text-on-warning">
        {t("scanSession.contentsUnread")}
      </p>
    );
  }
  const inSession = names(covered.map((d) => d.number));
  const outside = names(leftOut.map((query) => query.data?.number));
  return (
    <div className="max-w-sm space-y-1 text-sm text-on-secondary [overflow-wrap:anywhere]">
      {inSession && (
        <p className="font-medium text-on">
          {t("scanSession.covers", { documents: inSession })}
        </p>
      )}
      {outside && <p>{t("scanSession.leftOut", { documents: outside })}</p>}
    </div>
  );
}

/**
 * A scanning session that would not start. A `Sheet`, like the active session,
 * because it answers the same tap: `DocumentDetailModals` renders inline, so a
 * plain block would land below the line table, off the screen. Offer the retry
 * only where it can succeed, not after a 403.
 */
export function WmsStartFailure({
  message,
  dialogLabel,
  closeLabel,
  onClose,
  retry,
  requestApproval,
  heldSession,
  refused = false,
}: WmsStartFailureProps) {
  const { t } = useTranslation("warehouse");
  const Icon = refused ? Lock : AlertTriangle;
  const [discarding, setDiscarding] = useState(false);
  return (
    <Sheet
      open
      onClose={onClose}
      zIndex="modal"
      maxWidth="sm"
      aria-label={dialogLabel}
    >
      {/* A long refusal wraps on a phone and the panel is `overflow-hidden`,
          so the body needs its own scrolling region. */}
      <SheetBody
        role="alert"
        className="flex flex-col items-center justify-center gap-3 p-8 text-center"
      >
        <Icon
          className={
            refused ? "w-8 h-8 text-on-muted" : "w-8 h-8 text-amber-500"
          }
          aria-hidden="true"
        />
        <p className="text-sm text-on-secondary max-w-sm">{message}</p>
        {heldSession && (
          <HeldDocuments
            documentId={heldSession.documentId}
            selected={heldSession.selected}
          />
        )}
        <div className="flex flex-wrap justify-center gap-2">
          {heldSession && (
            <>
              <Button {...GROWS} onClick={() => void heldSession.onTakeOver()}>
                {heldSession.own
                  ? t("scanSession.continueOwn")
                  : t("scanSession.takeOver", { owner: heldSession.owner })}
              </Button>
              <Button
                {...GROWS}
                variant="outline"
                onClick={() => setDiscarding(true)}
              >
                {heldSession.own
                  ? t("scanSession.close")
                  : t("scanSession.discardAndStart", {
                      owner: heldSession.owner,
                    })}
              </Button>
            </>
          )}
          {requestApproval && (
            <Button {...GROWS} onClick={requestApproval.onRequest}>
              {requestApproval.label}
            </Button>
          )}
          {retry && (
            <Button {...GROWS} variant="outline" onClick={retry.onRetry}>
              {retry.label}
            </Button>
          )}
          <Button {...GROWS} variant="ghost" onClick={onClose}>
            {closeLabel}
          </Button>
        </div>
      </SheetBody>
      {heldSession && discarding && (
        <DiscardScansDialog
          documentId={heldSession.documentId}
          sessionId={heldSession.id}
          onConfirm={async () => {
            await heldSession.onRelease();
            setDiscarding(false);
          }}
          onCancel={() => setDiscarding(false)}
        />
      )}
    </Sheet>
  );
}
