import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useHasPermission } from "@/hooks/useHasPermission";
import { queryKeys } from "@/hooks/queries/keys";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import type { SlotDataMap } from "@/lib/moduleRegistry";
import { formatDecimalQty, formatMoney, todayIso } from "@/utils/formatters";
import { partnerSettlementsApi } from "@/modules/warehouse/api/partnerSettlements";
import { PartnerSettlementSheet } from "@/modules/warehouse/components/PartnerSettlementSheet";

/** The period a partner's sales open on: the last thirty days. */
const DEFAULT_DAYS = 30;

function daysAgoIso(days: number): string {
  const day = new Date();
  day.setDate(day.getDate() - days);
  const month = String(day.getMonth() + 1).padStart(2, "0");
  const date = String(day.getDate()).padStart(2, "0");
  return `${day.getFullYear()}-${month}-${date}`;
}

/**
 * What sold at a partner's places over a period, and the way to settle what
 * the partner reports — under the goods the partner's sheet lists.
 *
 * A slot, not an import: selling the goods is a dispatch, which is this
 * module's. With the module off the sheet still lists the goods, and nothing
 * is offered to settle them.
 */
export default function PartnerSettlementSlot({
  data,
}: {
  data: SlotDataMap["partner_goods_extra"];
}) {
  const { t, i18n } = useTranslation(["warehouse", "common"]);
  const lang = i18n.language?.substring(0, 2) ?? "en";
  const mayRead = useHasPermission("warehouse:read");
  const canWrite = useCanWrite("warehouse");
  const [dateFrom, setDateFrom] = useState(() => daysAgoIso(DEFAULT_DAYS));
  const [dateTo, setDateTo] = useState(todayIso);
  const [settling, setSettling] = useState(false);
  const periodValid = !!dateFrom && !!dateTo && dateFrom <= dateTo;

  const sold = useQuery({
    queryKey: queryKeys.documents.partnerSold(data.partnerId, dateFrom, dateTo),
    queryFn: () =>
      partnerSettlementsApi.sold({
        partner_id: data.partnerId,
        date_from: dateFrom,
        date_to: dateTo,
      }),
    enabled: mayRead && periodValid,
  });

  if (!mayRead) return null;
  const lines = sold.data?.lines ?? [];

  return (
    <div className="space-y-3 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-medium uppercase tracking-wide text-on-muted">
          {t("warehouse:partnerSettlement.soldTitle")}
        </h4>
        {canWrite && (
          <Button size="sm" variant="outline" onClick={() => setSettling(true)}>
            {t("warehouse:partnerSettlement.settle")}
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <DateInput
          id={`partner-sold-from-${data.partnerId}`}
          label={t("warehouse:filters.dateFrom")}
          value={dateFrom}
          onChange={setDateFrom}
          wrapperClassName="w-36"
          className="text-sm"
        />
        <span className="mb-2 text-on-secondary">–</span>
        <DateInput
          id={`partner-sold-to-${data.partnerId}`}
          label={t("warehouse:filters.dateTo")}
          value={dateTo}
          onChange={setDateTo}
          wrapperClassName="w-36"
          className="text-sm"
        />
      </div>
      {sold.isError ? (
        <InlineQueryError
          error={sold.error}
          onRetry={() => void sold.refetch()}
        />
      ) : lines.length === 0 ? (
        <p className="text-sm text-on-muted">
          {sold.isLoading
            ? t("common:messages.loading")
            : t("warehouse:partnerSettlement.noneSold")}
        </p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {lines.map((line) => (
            <li
              key={line.product_template_id ?? line.product_name}
              className="flex items-baseline justify-between gap-3 py-1.5"
            >
              <span className="min-w-0 truncate text-on">
                {line.product_name}
              </span>
              <span className="shrink-0 tabular-nums text-on-secondary">
                {formatQuantityLocalized(
                  t,
                  formatDecimalQty(line.quantity),
                  line.uom_symbol,
                )}
                {line.value != null &&
                  ` · ${formatMoney(line.value, sold.data?.currency, lang)}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {settling && (
        <PartnerSettlementSheet
          partnerId={data.partnerId}
          partnerName={data.partnerName}
          places={data.places}
          settlementCurrency={sold.data?.terms?.currency}
          settlementRate={sold.data?.terms?.exchange_rate}
          onClose={() => setSettling(false)}
        />
      )}
    </div>
  );
}
