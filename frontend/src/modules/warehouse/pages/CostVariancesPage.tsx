import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ReceiptText } from "lucide-react";
import { Card } from "@/components/ui/Card";
import LoadingSpinner from "@/components/LoadingSpinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { Pagination, TableOrCards } from "@/module-sdk";
import { ScrollRow } from "@/components/ui/ScrollRow";
import { QueryFailure } from "@/components/ui/QueryResult";
import { useMoney } from "@/hooks/useMoney";
import { formatDate } from "@/utils/formatters";
import { useCostVariances } from "@/modules/warehouse/hooks/useExtraCosts";
import type { CostVarianceList } from "@/modules/warehouse/api/extraCosts";

/**
 * Every delivery cost that reached no product, and what they add up to.
 *
 * The sums belong to no stock value: a variance is the figure and its reason,
 * not a ledger entry. They are kept per currency, because a variance is never
 * converted.
 */
const PAGE_SIZE = 50;

interface VarianceListProps {
  items: CostVarianceList["items"];
  /** One sum per currency. */
  totals: [string, string][];
}

function VarianceLink({ item }: { item: CostVarianceList["items"][number] }) {
  return (
    <Link
      to={`/warehouse/documents/${item.document_id}`}
      className="inline-block py-1 text-on-primary hover:underline"
    >
      {item.document_number ?? "—"}
    </Link>
  );
}

function VarianceKind({ item }: { item: CostVarianceList["items"][number] }) {
  const { t } = useTranslation("warehouse");
  return <>{t(`extraCosts.kind.${item.kind}`, { defaultValue: item.kind })}</>;
}

/** A phone gets one card per variance: five columns do not fit its width. */
function VarianceCards({ items, totals }: VarianceListProps) {
  const { t } = useTranslation("warehouse");
  const money = useMoney();
  return (
    <div className="text-sm">
      <ul className="divide-y divide-border">
        {items.map((item) => (
          <li key={item.id} className="space-y-1 py-3 first:pt-0">
            <div className="flex items-center justify-between gap-3">
              <VarianceLink item={item} />
              <span className="shrink-0 tabular-nums font-medium text-on">
                {money(Number(item.amount), item.currency)}
              </span>
            </div>
            <p className="text-xs text-on-secondary">
              {formatDate(item.occurred_on)} · <VarianceKind item={item} />
            </p>
            <p className="break-words text-on">{item.reason}</p>
          </li>
        ))}
      </ul>
      <dl className="border-t border-border">
        {totals.map(([currency, total]) => (
          <div
            key={currency}
            className="flex justify-between gap-3 pt-3 font-medium text-on"
          >
            <dt>{t("costVariances.total")}</dt>
            <dd className="tabular-nums">
              {money(Number(total), currency || null)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function VarianceTable({ items, totals }: VarianceListProps) {
  const { t } = useTranslation("warehouse");
  const money = useMoney();
  return (
    <ScrollRow arrows={false}>
      <table className="w-full text-left border-collapse text-sm">
        <thead>
          <tr className="border-b border-border text-xs font-medium text-on-secondary uppercase tracking-wider">
            <th scope="col" className="py-2 pr-3">
              {t("costVariances.columns.date")}
            </th>
            <th scope="col" className="py-2 px-3">
              {t("costVariances.columns.document")}
            </th>
            <th scope="col" className="py-2 px-3 text-right">
              {t("costVariances.columns.amount")}
            </th>
            <th scope="col" className="py-2 px-3">
              {t("costVariances.columns.kind")}
            </th>
            <th scope="col" className="py-2 px-3">
              {t("costVariances.columns.reason")}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} className="border-b border-border last:border-0">
              <td className="py-2 pr-3 whitespace-nowrap text-on-secondary">
                {formatDate(item.occurred_on)}
              </td>
              <td className="py-2 px-3">
                <VarianceLink item={item} />
              </td>
              <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap text-on">
                {money(Number(item.amount), item.currency)}
              </td>
              <td className="py-2 px-3 text-on">
                <VarianceKind item={item} />
              </td>
              <td className="py-2 px-3 text-on">{item.reason}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          {totals.map(([currency, total]) => (
            <tr key={currency} className="font-medium text-on">
              <th
                scope="row"
                colSpan={2}
                className="pt-3 pr-3 text-right text-sm"
              >
                {t("costVariances.total")}
              </th>
              <td className="pt-3 px-3 text-right tabular-nums whitespace-nowrap">
                {money(Number(total), currency || null)}
              </td>
              <td colSpan={2} />
            </tr>
          ))}
        </tfoot>
      </table>
    </ScrollRow>
  );
}

export default function CostVariancesPage() {
  const { t } = useTranslation("warehouse");
  const [offset, setOffset] = useState(0);
  const { data, isLoading, isError, error, refetch } = useCostVariances({
    limit: PAGE_SIZE,
    offset,
  });

  if (isError) {
    return (
      <QueryFailure
        error={error}
        message={t("costVariances.loadFailed")}
        onRetry={() => refetch()}
      />
    );
  }
  if (isLoading || !data) {
    return (
      <div className="flex justify-center py-20">
        <LoadingSpinner />
      </div>
    );
  }

  const totals = Object.entries(data.totals);

  return (
    <div className="space-y-4">
      <p className="text-sm text-on-secondary">
        {t("costVariances.notValued")}
      </p>

      {data.items.length === 0 ? (
        <EmptyState
          icon={ReceiptText}
          title={t("costVariances.empty")}
          description={t("costVariances.emptyHint")}
        />
      ) : (
        <Card className="p-4 sm:p-5">
          <TableOrCards
            table={<VarianceTable items={data.items} totals={totals} />}
            cards={<VarianceCards items={data.items} totals={totals} />}
          />
        </Card>
      )}

      <Pagination
        skip={offset}
        limit={PAGE_SIZE}
        total={data.total}
        onPrev={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
        onNext={() => setOffset(offset + PAGE_SIZE)}
      />
    </div>
  );
}
