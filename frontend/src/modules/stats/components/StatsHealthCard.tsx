import { Card } from "@/components/ui/Card";
import { StatStrip } from "@/module-sdk";
import { Button } from "@/components/ui/Button";
import { TranslateFn } from "@/types/i18n";
import { useMoney } from "@/hooks/useMoney";

type Props = {
  t: TranslateFn;
  needsAttentionCount: number;
  lowStockCount: number;
  /** `null` when nobody priced anything: "0.00" would read as "worth nothing". */
  totalInventoryValue: number | null;
  /**
   * The part of the value held by production runs under way: material taken off the
   * shelves that no record stands for yet. Shown so the total can be reconciled with
   * the rows.
   */
  workInProgressValue?: number;
  /**
   * Rows left out because their currency is stated and not the organization's:
   * currencies do not add up.
   */
  excludedOtherCurrencyCount?: number;
  /**
   * Receipts on the shelf posted at no cost. They add nothing, so the value is a lower
   * bound and the tile says so.
   */
  unvaluedStockCount?: number;
  /**
   * Records on the shelves with no price, when the value is read off the records. They
   * add nothing, so the value is a lower bound and the tile says so.
   */
  unpricedItemCount?: number;
  /**
   * Whom the value covers. The cost ledger knows products, not shelves, so its figure
   * is the organization's, unlike the counts above it, and the caption says so.
   */
  valueScope?: "organization" | "locations";
  showDetails: boolean;
  onToggleDetails: () => void;
  /**
   * Whether the total value renders (`show_inventory_value` in the module's settings,
   * off by default for a home). The two counts stay either way.
   */
  showInventoryValue?: boolean;
};

export function StatsHealthCard({
  t,
  needsAttentionCount,
  lowStockCount,
  totalInventoryValue,
  workInProgressValue = 0,
  excludedOtherCurrencyCount = 0,
  unvaluedStockCount = 0,
  unpricedItemCount = 0,
  valueScope = "locations",
  showDetails,
  onToggleDetails,
  showInventoryValue = true,
}: Props) {
  const money = useMoney();

  return (
    <Card className="p-4 sm:p-6 border border-transparent">
      <div className="mb-3.5 md:mb-5">
        <h2 className="text-sm md:text-xl font-semibold text-on">
          {t("stats:health.title")}
        </h2>
        <p className="text-sm text-on-secondary mt-1">
          {t("stats:health.subtitle")}
        </p>
      </div>

      <StatStrip
        items={[
          // Expired + expiring + running low, the same records as the products list's
          // "needs attention" filter the cell opens.
          {
            key: "attention",
            label: t("stats:health.needsAttention"),
            value: needsAttentionCount,
            tone: "warning",
            note: <span>{t("stats:health.needsAttentionHint")}</span>,
            href: "/inventory/items?filter=needs-attention",
          },
          {
            key: "low",
            label: t("stats:health.runningLow"),
            value: lowStockCount,
            tone: "info",
            note: <span>{t("stats:health.runningLowHint")}</span>,
            href: "/inventory/items?filter=low-stock",
          },
          ...(showInventoryValue
            ? [
                {
                  key: "value",
                  label: t("stats:health.totalValue"),
                  value:
                    totalInventoryValue === null
                      ? t("stats:health.valueUnknown")
                      : money(totalInventoryValue),
                  note: (
                    <>
                      <span>
                        {totalInventoryValue === null
                          ? t("stats:health.valueUnknownHint")
                          : valueScope === "organization"
                            ? t("stats:health.totalValueHintLedger")
                            : t("stats:health.totalValueHint")}
                      </span>
                      {totalInventoryValue !== null &&
                        workInProgressValue > 0 && (
                          <span>
                            {t("stats:health.workInProgress", {
                              amount: money(workInProgressValue),
                            })}
                          </span>
                        )}
                      {totalInventoryValue !== null &&
                        unpricedItemCount > 0 && (
                          <span className="text-on-warning">
                            {t("stats:health.unpricedItems", {
                              total: unpricedItemCount,
                            })}
                          </span>
                        )}
                      {excludedOtherCurrencyCount > 0 && (
                        <span className="text-on-warning">
                          {t("stats:costAnalysis.excludedOtherCurrency", {
                            count: excludedOtherCurrencyCount,
                          })}
                        </span>
                      )}
                      {/* A lower bound on an unknown value says nothing. */}
                      {totalInventoryValue !== null &&
                        unvaluedStockCount > 0 && (
                          <span className="text-on-warning">
                            {t("stats:health.unvaluedStock", {
                              total: unvaluedStockCount,
                            })}
                          </span>
                        )}
                    </>
                  ),
                },
              ]
            : []),
        ]}
      />

      {/* On a phone the button takes its own line: beside it the hint is a column
          four words tall. */}
      <div className="mt-4 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-on-secondary">
          {t("stats:health.actionsHint")}
        </p>
        <Button
          type="button"
          onClick={onToggleDetails}
          variant="outline"
          size="contentSm"
          className="shrink-0 px-3 py-2 text-xs font-medium hover:bg-surface"
        >
          {showDetails
            ? t("stats:health.hideDetails")
            : t("stats:health.showDetails")}
        </Button>
      </div>
    </Card>
  );
}
