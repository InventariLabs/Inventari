import { useTranslation } from "react-i18next";
import { Archive, Download, Loader2 } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/Button";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { dataExportApi } from "@/modules/settings/api/dataExport";
import { cn } from "@/lib/utils";
import {
  useDataExport,
  useStartDataExport,
} from "@/modules/settings/hooks/useDataExport";
import { formatBytes, formatDateTime } from "@/utils/formatters";

const ROW = "gap-4 px-4 py-4 rounded-none focus-visible:ring-inset group";

function RowIcon({ children }: { children: React.ReactNode }) {
  return (
    <div className="w-9 h-9 rounded-xl bg-surface-raised flex items-center justify-center text-on-muted group-hover:text-accent-600 transition-colors shrink-0">
      {children}
    </div>
  );
}

/** An administrator's way to take everything away: ask for the ZIP, watch it
 * being made, download it. */
export default function DataCopyRow() {
  const { t } = useTranslation(["common"]);
  const { data: job, error, isError, isLoading, refetch } = useDataExport();
  const start = useStartDataExport();
  const preparing = start.isPending || job?.status === "running";

  // With no answer at all, nothing is known about a copy: not that there is none.
  if (isError && job === undefined) {
    return (
      <InlineQueryError
        error={error}
        message={t("settings.data.copyUnread")}
        onRetry={() => void refetch()}
        className="px-4 py-4"
      />
    );
  }

  if (job?.status === "done" && !preparing) {
    return (
      <div className="flex items-center">
        <a
          href={dataExportApi.fileUrl(job.id)}
          download
          className={cn(
            buttonVariants({ variant: "ghost", size: "row" }),
            ROW,
            "flex-1 min-w-0",
          )}
        >
          <RowIcon>
            <Download size={17} />
          </RowIcon>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-on">
              {t("settings.data.copyDownload")}
            </p>
            <p className="text-xs text-on-muted mt-0.5">
              {t("settings.data.copyReady", {
                size: formatBytes(job.size_bytes ?? 0),
                date: formatDateTime(job.expires_at),
              })}
            </p>
          </div>
        </a>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mx-2 shrink-0"
          onClick={() => start.mutate()}
        >
          {t("settings.data.copyAgain")}
        </Button>
      </div>
    );
  }

  const percent = job?.total
    ? Math.floor((job.processed / job.total) * 100)
    : 0;

  return (
    <Button
      type="button"
      onClick={() => start.mutate()}
      disabled={preparing || isLoading}
      variant="ghost"
      size="row"
      className={ROW}
    >
      <RowIcon>
        {preparing ? (
          <Loader2 size={17} className="animate-spin" />
        ) : (
          <Archive size={17} />
        )}
      </RowIcon>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-on">
          {t("settings.data.copyTitle")}
        </p>
        <p className="text-xs text-on-muted mt-0.5" aria-live="polite">
          {preparing
            ? t("settings.data.copyPreparing", { percent })
            : t("settings.data.copyDesc")}
        </p>
        {!preparing && job?.status === "failed" && (
          <p role="alert" className="text-xs text-on-danger mt-0.5">
            {job.error}
          </p>
        )}
      </div>
    </Button>
  );
}
