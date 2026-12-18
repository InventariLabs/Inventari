import { useTranslation } from "react-i18next";
import { ListOrdered } from "lucide-react";

interface SummaryLinesProps {
  summary: {
    lines_count: number;
    /** What the first lines carry, where the target's module names them. */
    line_names?: string[];
  };
}

/** How many lines a request is about, and what the first of them carry. */
export function SummaryLines({ summary }: SummaryLinesProps) {
  const { t } = useTranslation("approvals");
  const { lines_count: count, line_names: names = [] } = summary;
  return (
    <>
      <span className="inline-flex items-center gap-1.5">
        <ListOrdered size={14} className="text-on-muted" />
        {t("dashboard.targetSummary.linesCount", { count })}
      </span>
      {names.length > 0 && (
        <span className="min-w-0 break-words text-on">
          {names.join(", ")}
          {count > names.length && ", …"}
        </span>
      )}
    </>
  );
}
