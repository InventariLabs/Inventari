import { AlertTriangle, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/Button";
import { Sheet, SheetBody } from "@/components/ui/Sheet";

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
   * `onRelease` discards its scans.
   */
  heldSession?: {
    owner: string;
    own?: boolean;
    onTakeOver: () => void | Promise<void>;
    onRelease: () => void | Promise<void>;
  };
  /** A refusal is not a malfunction, and the icon should not say it is. */
  refused?: boolean;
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
        <div className="flex flex-wrap justify-center gap-2">
          {heldSession && (
            <>
              <Button size="sm" onClick={() => void heldSession.onTakeOver()}>
                {heldSession.own
                  ? t("scanSession.continueOwn")
                  : t("scanSession.takeOver", { owner: heldSession.owner })}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void heldSession.onRelease()}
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
            <Button size="sm" onClick={requestApproval.onRequest}>
              {requestApproval.label}
            </Button>
          )}
          {retry && (
            <Button size="sm" variant="outline" onClick={retry.onRetry}>
              {retry.label}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onClose}>
            {closeLabel}
          </Button>
        </div>
      </SheetBody>
    </Sheet>
  );
}
