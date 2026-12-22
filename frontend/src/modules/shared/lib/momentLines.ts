import { formatDate, formatDateTime } from "@/utils/formatters";
import type { TranslateFn } from "@/types/i18n";

/**
 * How a row dates what a document did.
 *
 * A document is filed, searched and printed under its own date, while a row
 * about what it did shows the moment it was done. When the two fall on one
 * day the moment says both; on different days each is named, so neither is
 * read as the other.
 */
export function momentLines(
  t: TranslateFn,
  moment: string,
  documentDate: string | null | undefined,
  done = true,
): string[] {
  const when = formatDateTime(moment);
  if (!documentDate || formatDate(documentDate) === formatDate(moment)) {
    return [when];
  }
  return [
    done
      ? t("common:moment.done", { moment: when })
      : t("common:moment.created", { moment: when }),
    t("common:moment.documentDate", { date: formatDate(documentDate) }),
  ];
}
