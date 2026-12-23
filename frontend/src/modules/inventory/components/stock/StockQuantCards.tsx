/**
 * The shelves on a phone — one card a shelf.
 *
 * Six columns wrap into gibberish on a narrow screen, so the card leads
 * with the place and the number a picker can actually take.
 */
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { formatDate, formatDecimalQty } from "@/utils/formatters";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import type { StockQuantRow } from "@/lib/api/stockQuants";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";

interface StockQuantCardsProps {
  rows: StockQuantRow[];
}

export function StockQuantCards({ rows }: StockQuantCardsProps) {
  const { t } = useTranslation(["inventory", "common"]);
  const placeName = useStorageLocationLabels(
    rows.map((row) => row.location_id),
  );

  const quantity = (
    value: string | number,
    symbol: string | null | undefined,
  ) => formatQuantityLocalized(t, formatDecimalQty(value), symbol);

  return (
    <ul className="space-y-3">
      {rows.map((row) => {
        // A held or partly reserved batch has less available than it has on
        // the shelf. One unlabelled figure read as "there is none": the card
        // names both figures whenever they differ.
        const showOnHand =
          Number(row.quantity) !== Number(row.available_quantity);
        return (
          <li
            key={row.id}
            className="bg-surface-card rounded-xl shadow-sm border border-border p-4 space-y-2"
          >
            <div className="flex items-start justify-between gap-3">
              <span className="row-name font-medium text-on">
                {row.product_name ?? "—"}
              </span>
              <dl className="shrink-0 text-right text-sm">
                {showOnHand && (
                  <div>
                    <dt className="text-[10px] font-medium uppercase tracking-wide text-on-muted">
                      {t("inventory:stock.columns.quantity")}
                    </dt>
                    <dd className="tabular-nums text-on whitespace-nowrap">
                      {quantity(row.quantity, row.uom_symbol)}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-on-muted">
                    {t("inventory:stock.columns.available")}
                  </dt>
                  <dd className="tabular-nums text-on whitespace-nowrap">
                    {quantity(row.available_quantity, row.uom_symbol)}
                  </dd>
                </div>
              </dl>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-on-muted">
              <span>
                {[
                  placeName(row.location_id, row.location_name),
                  row.lot_name,
                  row.expiry_date
                    ? t("inventory:stock.expires", {
                        date: formatDate(row.expiry_date),
                      })
                    : null,
                  row.at_partner_name
                    ? t("inventory:stock.atPartner", {
                        partner: row.at_partner_name,
                      })
                    : null,
                  Number(row.reserved_quantity) > 0
                    ? t("inventory:stock.reservedShort", {
                        quantity: quantity(
                          row.reserved_quantity,
                          row.uom_symbol,
                        ),
                      })
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {row.lot_status && row.lot_status !== "active" ? (
                <Badge variant="warning">
                  {t(`inventory:lot.status.${row.lot_status}`, {
                    defaultValue: row.lot_status,
                  })}
                </Badge>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
