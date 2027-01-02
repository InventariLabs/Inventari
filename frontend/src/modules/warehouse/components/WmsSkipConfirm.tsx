import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { formatDecimalQty } from "@/utils/formatters";

interface SkippableLine {
  id: string;
  product_name?: string | null;
  expected_quantity: number;
  uom_symbol?: string | null;
}

interface Props<L extends SkippableLine> {
  /** The line the worker asked to skip; the dialog is open while it is set. */
  line: L | null;
  title: string;
  /** What will not happen, naming the product and the quantity on the line. */
  message: (values: { product: string; quantity: string }, line: L) => string;
  /** What the scans have counted on the line, which a skip discards. */
  scanned: (line: L) => number;
  confirmLabel: string;
  onConfirm: (line: L) => void;
  onCancel: () => void;
}

/**
 * Asked before a picking or receiving session skips a line, as a skip leaves
 * the line unresolved, drops what was scanned on it and is one tap from the
 * row. It asks no reason, unlike a shortfall: the server keeps none for a skip,
 * and the line stays on the list with an Undo.
 */
export function WmsSkipConfirm<L extends SkippableLine>({
  line,
  title,
  message,
  scanned,
  confirmLabel,
  onConfirm,
  onCancel,
}: Props<L>) {
  const { t } = useTranslation("warehouse");
  const amount = (quantity: number) =>
    formatQuantityLocalized(t, formatDecimalQty(quantity), line?.uom_symbol);
  const counted = line ? scanned(line) : 0;
  const question = line
    ? message(
        {
          product: line.product_name ?? "",
          quantity: amount(line.expected_quantity),
        },
        line,
      )
    : "";
  return (
    <ConfirmDialog
      open={line !== null}
      title={title}
      message={
        counted > 0
          ? `${question} ${t("scanSession.skipLosesScans", { scanned: amount(counted) })}`
          : question
      }
      confirmLabel={confirmLabel}
      onConfirm={() => {
        if (line) onConfirm(line);
      }}
      onCancel={onCancel}
    />
  );
}
