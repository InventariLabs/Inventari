import { useTranslation } from "react-i18next";
import type { StatItem } from "@/module-sdk";
import { formatDateTime } from "@/utils/formatters";
import type { StockTakeReport } from "../types/stock-takes";

/** When the count was made. */
export function ReportTimes({ report }: { report: StockTakeReport }) {
  const { t } = useTranslation(["stock_takes"]);
  return (
    <>
      {report.started_at && (
        <span>
          {t("report.startedAt")}: {formatDateTime(report.started_at)}
        </span>
      )}
      {report.completed_at && (
        <span>
          {t("report.completedAt")}: {formatDateTime(report.completed_at)}
        </span>
      )}
    </>
  );
}

/**
 * The report's figures on a phone, as running words. Six cells of the wide
 * strip would leave room for two of the lines the report is opened for.
 */
export function ReportFigures({ items }: { items: StatItem[] }) {
  return (
    <dl className="flex flex-wrap gap-x-3 text-xs">
      {items.map((item) => (
        <div key={item.key} className="flex gap-1">
          <dt className="text-on-secondary">{item.label}:</dt>
          <dd className="font-semibold tabular-nums text-on">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
