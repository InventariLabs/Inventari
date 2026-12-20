import { useTranslation } from "react-i18next";

import { Card } from "@/components/ui/Card";
import { QueryFailure } from "@/components/ui/QueryResult";
import { useComingDemand } from "@/modules/maker/hooks/usePlanning";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { formatDate } from "@/utils/formatters";

/**
 * What will be asked for over the coming weeks although no order says it yet
 * (a customer's standing order, say), so it can be planned in time. Nothing
 * is drawn while nobody expects anything.
 */
export function ComingDemandList() {
  const { t } = useTranslation("maker");
  const demand = useComingDemand();
  if (demand.isError) {
    return (
      <QueryFailure
        error={demand.error}
        message={t("planning.demand.loadFailed")}
        onRetry={() => demand.refetch()}
      />
    );
  }
  const rows = demand.data?.items ?? [];
  if (rows.length === 0) return null;
  return (
    <section className="space-y-3" aria-labelledby="maker-demand-heading">
      <h2 id="maker-demand-heading" className="text-sm font-semibold text-on">
        {t("planning.demand.title")}
      </h2>
      <p className="m-0 text-sm text-on-secondary">
        {t("planning.demand.hint")}
      </p>
      <Card className="p-0">
        <ul className="m-0 list-none p-0">
          {rows.map((row, index) => (
            <li
              key={index}
              className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3 text-sm first:border-t-0"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-on">{row.name}</span>
                <span className="block text-on-secondary">
                  {formatDate(row.day)}
                  {row.note ? ` · ${row.note}` : ""}
                </span>
              </span>
              <span className="tabular-nums text-on">
                {formatQuantityLocalized(t, row.quantity, row.uom_symbol)}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}
