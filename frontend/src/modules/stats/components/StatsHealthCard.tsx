import { Card } from "@/components/ui/Card";
import { StatStrip } from "@/module-sdk";
import { Button } from "@/components/ui/Button";
import { TranslateFn } from "@/types/i18n";
import { useMoney } from "@/hooks/useMoney";

type Props = {
  t: TranslateFn;
  needsAttentionCount: number;
  lowStockCount: number;
  /**
   * What the stock is worth, or `null` when nobody priced anything: the sum
   * of no prices is not zero, and "0.00" read as "worth nothing".
   */
  totalInventoryValue: number | null;
  /**
   * How much of the value is work a production run under way still holds:
   * material taken off the shelves that no record stands for yet. Said
   * beside the figure so the total can be reconciled with the rows.
   */
  workInProgressValue?: number;
  /**
   * Rows left out of the value because their currency is neither the
   * organization's nor unstated. Two currencies do not add, and dropping
   * them without a word turns "we cannot total this" into a confident sum.
   */
  excludedOtherCurrencyCount?: number;
  /**
   * Receipts on the shelf that were posted at no cost. They add nothing to
   * the value, so the figure beside this count is a lower bound — and the
   * tile says so rather than presenting it as the total.
   */
  unvaluedStockCount?: number;
  /**
   * Records on the shelves with no price, when the value is read off the
   * records. They add nothing to it, so the figure beside them is a lower
   * bound — and the tile says so.
   */
  unpricedItemCount?: number;
  /**
   * Whom the value is about. The cost ledger knows products, not shelves,
   * so a figure read from it is the organization's — the caption says so
   * instead of claiming "all items" over a different population than the
   * counts above it.
   */
  valueScope?: "organization" | "locations";
  showDetails: boolean;
  onToggleDetails: () => void;
  /**
   * Whether the total-value signal renders. The value is a business metric;
   * the home profile presets it off through the stats module's settings
   * (`show_inventory_value`), and an admin can flip it back. The
   * "needs attention" and "running low" signals stay either way — those are
   * the questions a home pantry asks too.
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

  // As many tiles as are on screen — the subtitle counts them. The
  // needs-attention tile stopped depending on expiry tracking the moment
  // its number grew to include running low: a workspace with no dates can
  // still have an empty shelf, and a tile that stayed at zero by definition
  // was the old number, not this one.
  const signalCount = 2 + (showInventoryValue ? 1 : 0);

  return (
    <Card className="p-4 sm:p-6 border border-transparent">
      <div className="mb-5">
        <h2 className="text-lg sm:text-xl font-semibold text-on">
          {t("stats:health.title")}
        </h2>
        <p className="text-sm text-on-secondary mt-1">
          {/* As many as are on screen. The sentence said "three" whatever the
              grid showed, and a workspace that keeps no dates showed two. */}
          {t("stats:health.subtitle", { count: signalCount })}
        </p>
      </div>

      <StatStrip
        items={[
          // The number is expired + expiring + running low; the products
          // list's "needs attention" filter is those records, so the cell
          // opens what it counts rather than every record.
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
          // The value is a business metric read off a cost ledger; the home
          // profile presets the signal off through the module's settings, and
          // an admin can flip it back.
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
                      {/* A bound on an unknown value says nothing: "Unknown"
                          already says why. */}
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

      {/* On a phone the button takes a line of its own: beside it the hint
          was a column four words tall. */}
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
