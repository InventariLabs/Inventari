import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

/**
 * The one shortage signal the list shows: on a grid card, in a table row and
 * in a phone's row.
 *
 * The detail page calls a draft's shortage a blocker: "completing this run
 * will be refused". A card that said nothing about it made the planner open
 * drafts one by one to learn which ones would be refused. The count is the
 * server's — the same function completion refuses with, at the order's own
 * output location — so the list, the detail page and the refusal cannot
 * disagree.
 */
export function ProductionShortageSignal({
  count,
  brief = false,
}: {
  count: number | null | undefined;
  /** One line, for a phone's row. */
  brief?: boolean;
}) {
  const { t } = useTranslation("maker");
  if (typeof count !== "number" || count <= 0) return null;
  return (
    <div
      className={cn(
        "text-xs font-medium text-red-600 dark:text-red-400",
        !brief && "mt-1",
      )}
      data-testid="maker-order-shortage"
    >
      {brief
        ? t("productionList.card.shortageBrief", { count })
        : t("productionList.card.shortage", { count })}
    </div>
  );
}
