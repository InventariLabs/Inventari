import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { PhoneList, PhoneListRow } from "@/module-sdk";
import type { StockTakeSummary } from "@/modules/stock_takes/types/stock-takes";
import {
  destinationOf,
  progressPercentOf,
  rowsToCount,
  statusTone,
} from "@/modules/stock_takes/stockTakeSummary";
import { formatDateTime, formatPercentLocale } from "@/utils/formatters";

/**
 * The stock takes on a phone. The whole row leads where the wide card's
 * buttons lead: to the count, or to the report of a finished one.
 */
export function StockTakePhoneList({
  stockTakes,
  placeOf,
  statusOf,
}: {
  stockTakes: StockTakeSummary[];
  placeOf: (stockTake: StockTakeSummary) => string | null;
  /** The status in words. */
  statusOf: (stockTake: StockTakeSummary) => string;
}) {
  const { t } = useTranslation("stock_takes");
  return (
    <PhoneList data-testid="stock-take-phone-list">
      {stockTakes.map((stockTake) => (
        <PhoneListRow
          key={stockTake.id}
          to={destinationOf(stockTake)}
          title={stockTake.name}
          badges={
            <>
              <Badge variant={statusTone(stockTake.status)}>
                {statusOf(stockTake)}
              </Badge>
              {stockTake.discrepancies_count > 0 && (
                <Badge variant="danger">
                  {t("differencesBadge", {
                    count: stockTake.discrepancies_count,
                  })}
                </Badge>
              )}
            </>
          }
          value={`${stockTake.counted_items_count} / ${rowsToCount(stockTake)}`}
          subValue={formatPercentLocale(progressPercentOf(stockTake), 0)}
        >
          <p className="mt-0.5 break-words text-xs text-on-secondary">
            {placeOf(stockTake) || t("unknownPlace")}
          </p>
          <p className="break-words text-xs text-on-muted">
            {[formatDateTime(stockTake.started_at), stockTake.started_by_name]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </PhoneListRow>
      ))}
    </PhoneList>
  );
}
