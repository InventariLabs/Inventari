import { useTranslation } from "react-i18next";

import { formatQuantityLocalized, Table, Th } from "@/module-sdk";
import { cn } from "@/lib/utils";
import { formatMoney, formatUnitPrice } from "@/utils/formatters";
import type { ApprovalRequest } from "@/modules/approvals/api/approvals";
import { SummaryLines } from "@/modules/approvals/components/SummaryLines";

interface RequestLinesProps {
  request: ApprovalRequest;
  currency: string | null;
  /** Two-line rows instead of columns, for a single-pane screen. */
  stacked?: boolean;
}

/** What is being signed for, line by line, where the target's module says. */
export function RequestLines({
  request,
  currency,
  stacked,
}: RequestLinesProps) {
  const { t } = useTranslation("approvals");
  const lines = request.target_lines ?? [];
  const summary = request.target_summary;
  if (lines.length === 0) {
    // A module that names no lines still says how many there are.
    if (!summary?.lines_count) return null;
    return (
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm text-on-secondary md:px-6">
        <SummaryLines summary={summary} />
      </p>
    );
  }
  const more = (summary?.lines_count ?? lines.length) - lines.length;

  const rows = lines.map((line, index) => ({
    key: index,
    name: line.name,
    quantity: formatQuantityLocalized(t, line.quantity, line.uom_symbol),
    each:
      line.unit_price == null
        ? null
        : formatUnitPrice(line.unit_price, currency),
    sum:
      line.unit_price == null
        ? null
        : formatMoney(
            Number(line.quantity) * Number(line.unit_price),
            currency,
          ),
  }));
  // Nothing priced: columns of dashes would say less than no columns.
  const priced = rows.some((row) => row.each !== null);
  const rest = more > 0 && (
    <p className="px-4 py-2 text-xs text-on-muted md:px-6">
      {t("queue.lines.more", { count: more })}
    </p>
  );

  if (stacked) {
    return (
      <>
        <ul className="divide-y divide-border">
          {rows.map((row) => (
            <li
              key={row.key}
              className="flex items-center justify-between gap-3 px-4 py-2"
            >
              <span className="min-w-0 break-words">
                <span className="block text-sm text-on">{row.name}</span>
                <span className="block text-xs text-on-muted">
                  {[row.quantity, row.each].filter(Boolean).join(" × ")}
                </span>
              </span>
              <span className="shrink-0 text-sm tabular-nums text-on">
                {row.sum}
              </span>
            </li>
          ))}
        </ul>
        {rest}
      </>
    );
  }

  const head = "bg-surface-card text-[10px] tracking-widest text-on-muted";
  const cell = "px-4 py-2 text-sm tabular-nums";
  const figure = `${cell} whitespace-nowrap text-right`;
  const firstHead = cn(head, "md:pl-6");
  const figureHead = cn(head, "text-right");
  const lastHead = cn(figureHead, "md:pr-6");
  return (
    <>
      <Table caption={t("queue.lines.caption")}>
        <thead>
          <tr>
            <Th className={firstHead}>{t("queue.lines.item")}</Th>
            <Th className={figureHead}>{t("queue.lines.quantity")}</Th>
            {priced && (
              <>
                <Th className={figureHead}>{t("queue.lines.price")}</Th>
                <Th className={lastHead}>{t("queue.lines.value")}</Th>
              </>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <tr key={row.key}>
              {/* `anywhere` lets a name with no spaces give the figures room. */}
              <td
                className={`${cell} [overflow-wrap:anywhere] text-on md:pl-6`}
              >
                {row.name}
              </td>
              <td className={`${figure} text-on`}>{row.quantity}</td>
              {priced && (
                <>
                  <td className={`${figure} text-on-secondary`}>
                    {row.each ?? "—"}
                  </td>
                  <td className={`${figure} text-on md:pr-6`}>
                    {row.sum ?? "—"}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
        {priced && summary?.total_value != null && (
          <tfoot>
            <tr className="border-t border-border">
              <th
                scope="row"
                colSpan={3}
                className={`${cell} text-left font-medium text-on md:pl-6`}
              >
                {t("queue.lines.total")}
              </th>
              <td className={`${figure} font-medium text-on md:pr-6`}>
                {formatMoney(summary.total_value, currency)}
              </td>
            </tr>
          </tfoot>
        )}
      </Table>
      {rest}
    </>
  );
}
