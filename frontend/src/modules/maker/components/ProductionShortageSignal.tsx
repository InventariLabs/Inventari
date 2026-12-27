import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

/**
 * The one shortage signal of the list: grid card, table row and phone row. The
 * count is the server's, from the function completion refuses with at the
 * order's own output location, so the list, the detail page and the refusal
 * agree.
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
