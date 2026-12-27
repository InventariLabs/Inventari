import { AlertTriangle, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { useCanWrite } from "@/hooks/useCanWrite";
import { cn } from "@/lib/utils";
import type { TargetApprovalRequest } from "@/lib/moduleRegistry";
import { formatDateTime } from "@/utils/formatters";

interface DocumentApprovalRejectedBannerProps {
  /**
   * `null`/`undefined` means no request, or one that does not speak for the
   * document as it stands (see `speakingApproval` on the detail page). Any
   * state but REJECTED renders nothing.
   */
  approval: TargetApprovalRequest | null | undefined;
  documentId: string;
  className?: string;
}

/**
 * Shown while the latest approval request was REJECTED and still speaks for the
 * document: the reason, who rejected it, and, with the right to write, a link
 * to edit and re-submit.
 */
export function DocumentApprovalRejectedBanner({
  approval,
  documentId,
  className,
}: DocumentApprovalRejectedBannerProps) {
  const { t } = useTranslation("warehouse");
  const canWrite = useCanWrite("warehouse");
  if (approval?.status !== "REJECTED") return null;
  const rejection = approval.decisions?.find((d) => d.status === "REJECTED");
  if (!rejection) return null;

  // Outside the interpolation object: check-i18n-keys sees only top-level t()
  // calls and reports a nested key as orphaned.
  const approverName =
    rejection.approver_name ?? t("detail.rejectedBanner.someone");

  return (
    <div
      role="alert"
      data-testid="approval-rejected-banner"
      className={cn(
        "flex flex-col gap-2 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800",
        "sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <div className="flex items-start gap-2">
        <AlertTriangle size={18} className="mt-0.5 shrink-0 text-red-600" />
        <div>
          <p className="font-semibold">
            {t("detail.rejectedBanner.title", { name: approverName })}
          </p>
          {rejection.decided_at && (
            <p className="text-xs text-red-700">
              {formatDateTime(rejection.decided_at)}
            </p>
          )}
          {rejection.notes && (
            <p className="mt-0.5 italic text-red-700">
              &ldquo;{rejection.notes}&rdquo;
            </p>
          )}
        </div>
      </div>
      {canWrite && (
        <Link
          to={`/warehouse/documents/${documentId}#edit`}
          // The same page: a history entry of its own would cost a press of
          // Back that changes nothing.
          replace
          className={cn(
            "inline-flex items-center justify-center gap-1.5 self-start sm:self-auto",
            "h-8 px-3 rounded-lg border border-border bg-surface-card hover:bg-surface-raised",
            "active:bg-surface-raised text-sm font-medium text-on-secondary",
          )}
        >
          <RefreshCw size={14} />
          {t("detail.rejectedBanner.cta")}
        </Link>
      )}
    </div>
  );
}
