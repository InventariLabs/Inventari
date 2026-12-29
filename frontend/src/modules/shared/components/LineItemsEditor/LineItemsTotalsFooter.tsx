import { formatMoney } from "@/utils/formatters";
import type { LineItemsEditorLabels, LineItemsTotals } from "./types";

/** What the lines add up to; tax has its own row only when there is some. */
export function LineItemsTotalsFooter({
  totals,
  currency,
  lang,
  labels,
}: {
  totals: LineItemsTotals;
  currency?: string | null;
  lang: string;
  labels: LineItemsEditorLabels;
}) {
  return (
    <div className="border-t border-border px-4 py-4">
      <div className="flex flex-col items-end gap-1 px-2">
        <div className="flex flex-wrap items-center justify-end gap-x-3">
          <span className="text-sm text-on-secondary">{labels.subtotal}:</span>
          <span className="text-base md:text-lg font-medium text-on">
            {formatMoney(totals.subtotal, currency, lang)}
          </span>
        </div>
        {Number(totals.tax) > 0 && (
          <div className="flex flex-wrap items-center justify-end gap-x-3">
            <span className="text-sm text-on-secondary">
              {labels.taxAmount}:
            </span>
            <span className="text-base md:text-lg font-medium text-on">
              {formatMoney(totals.tax, currency, lang)}
            </span>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-x-3">
          <span className="text-sm text-on-secondary">{labels.total}:</span>
          <span className="text-xl font-semibold text-on">
            {formatMoney(totals.total, currency, lang)}
          </span>
        </div>
      </div>
    </div>
  );
}
