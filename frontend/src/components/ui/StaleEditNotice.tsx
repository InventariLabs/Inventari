import { useTranslation } from "react-i18next";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { EditConflict } from "@/hooks/useEditConflict";

interface StaleEditNoticeProps {
  conflict: EditConflict;
  /**
   * What happened and what refreshing does to what the reader typed: the
   * screen knows whether it keeps the edits, so it writes the sentence.
   */
  message: string;
}

/**
 * Said when somebody else saved the record while this form was open, and the
 * form's save was refused for it (`useEditConflict`). Renders nothing until
 * then, so a form places it unconditionally.
 *
 * Saving again cannot help — it names the same old copy — so the notice
 * offers the one step that does: loading the record as it stands now.
 */
export function StaleEditNotice({ conflict, message }: StaleEditNoticeProps) {
  const { t } = useTranslation("common");
  if (!conflict.stale) return null;
  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-on-warning sm:flex-row sm:items-center"
    >
      <div className="flex flex-1 items-start gap-2">
        <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden />
        <p>{message}</p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={conflict.refresh}
        isLoading={conflict.isRefreshing}
        leftIcon={<RefreshCw size={14} aria-hidden />}
      >
        {t("actions.refresh")}
      </Button>
    </div>
  );
}
