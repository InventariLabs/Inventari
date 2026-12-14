import { toCsv } from "@/lib/csv";
import {
  documentTitle,
  documentTypeWord,
} from "@/modules/warehouse/lib/documentTitle";
import type {
  DocumentStatus,
  WarehouseDocumentRow,
} from "@/modules/warehouse/types";
import { formatDateTime, formatLocale } from "@/utils/formatters";

type TFunc = (key: string, options?: Record<string, unknown>) => string;

const STATUS_KEYS: Record<DocumentStatus, string> = {
  DRAFT: "warehouse:status.DRAFT",
  PENDING_APPROVAL: "warehouse:status.PENDING_APPROVAL",
  CONFIRMED: "warehouse:status.CONFIRMED",
  COMPLETED: "warehouse:status.COMPLETED",
  CANCELLED: "warehouse:status.CANCELLED",
};

/**
 * The chosen documents as the list names them: kinds and statuses in words,
 * the moment in the reader's zone and the amount with their decimal mark,
 * beside the currency it is in.
 */
export function exportDocumentsCsv(
  docs: WarehouseDocumentRow[],
  t: TFunc,
): string {
  const header = [
    t("warehouse:bulk.csv.number"),
    t("warehouse:bulk.csv.type"),
    t("warehouse:bulk.csv.status"),
    t("warehouse:bulk.csv.partner"),
    t("warehouse:bulk.csv.createdAt"),
    t("warehouse:bulk.csv.total"),
    t("warehouse:bulk.csv.currency"),
  ];
  // Money keeps its two places, and no thousands separator a sheet would
  // read as text.
  const amount = new Intl.NumberFormat(formatLocale(), {
    useGrouping: false,
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
  const rows = docs.map((d) => {
    const total = d.total_gross ?? d.total_net;
    return [
      documentTitle(t, d),
      documentTypeWord(t, d),
      t(STATUS_KEYS[d.status as DocumentStatus] ?? d.status),
      d.partner_snapshot?.name ?? "",
      formatDateTime(d.created_at),
      total == null ? "" : amount.format(Number(total)),
      total == null ? "" : (d.currency ?? ""),
    ];
  });
  return toCsv([header, ...rows]);
}
