import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import LoadingSpinner from "@/components/LoadingSpinner";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { useAuthStore } from "@/store/authStore";
import { formatDecimalQty } from "@/utils/formatters";
import {
  useDocumentScanSession,
  type ScanSessionDelivery,
} from "@/modules/warehouse/hooks/useDocumentScanSession";

interface Props {
  /** A document the session covers, which is how the server addresses it. */
  documentId: string;
  sessionId: string;
  /** Rejects to keep the question open with the server's reason. */
  onConfirm: () => Promise<unknown>;
  onCancel: () => void;
}

/**
 * Asked before a session's scans are discarded, which cannot be undone. It
 * names whose scans they are and every document of the session with what was
 * scanned on it: a session over several documents loses them all.
 *
 * Mounted only while the question is open, so it reads the session afresh.
 */
export function DiscardScansDialog({
  documentId,
  sessionId,
  onConfirm,
  onCancel,
}: Props) {
  const { t } = useTranslation("warehouse");
  const userId = useAuthStore((state) => state.user?.id);
  const { data, isFetching, isError } = useDocumentScanSession(documentId, {
    readAfresh: true,
  });
  const session = data?.id === sessionId ? data : null;
  const owner =
    session && session.assigned_to !== userId ? session.assigned_to_name : null;
  return (
    <ConfirmDialog
      open
      title={t("scanSession.closeTitle")}
      message={
        owner
          ? t("scanSession.closeMessageOf", { owner })
          : t("scanSession.closeMessage")
      }
      confirmLabel={t("scanSession.closeConfirm")}
      variant="danger"
      confirmDisabled={isFetching}
      errorFallback={t("scanSession.closeFailed")}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {isFetching ? (
        <LoadingSpinner />
      ) : isError ? (
        <p className="text-sm text-on-warning">
          {t("scanSession.contentsUnread")}
        </p>
      ) : (
        session && <ScannedByDelivery deliveries={session.deliveries} />
      )}
    </ConfirmDialog>
  );
}

/** What a discard undoes: each delivery with what was scanned on it. */
export function ScannedByDelivery({
  deliveries,
}: {
  deliveries: ScanSessionDelivery[];
}) {
  const { t } = useTranslation("warehouse");
  return (
    // Many documents scroll here, so the buttons stay on screen.
    <ul className="max-h-48 space-y-1 overflow-y-auto text-sm text-on-secondary [overflow-wrap:anywhere]">
      {deliveries.map((delivery) => (
        <li key={delivery.documentId}>
          {delivery.number && (
            <span className="font-medium text-on">{delivery.number}: </span>
          )}
          {delivery.scanned.length > 0
            ? delivery.scanned
                .map(
                  (line) =>
                    `${line.name} — ${formatQuantityLocalized(t, formatDecimalQty(line.quantity), line.unit)}`,
                )
                .join("; ")
            : t("scanSession.nothingScanned")}
        </li>
      ))}
    </ul>
  );
}
