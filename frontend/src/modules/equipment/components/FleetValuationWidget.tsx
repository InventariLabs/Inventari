import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { BarChart3 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryFailure } from "@/components/ui/QueryResult";
import { StatStrip } from "@/module-sdk";
import { useFleetValuation } from "@/modules/equipment/hooks/useValuation";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { getCategoryLabel } from "@/modules/equipment/components/assetUtils";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/utils/formatters";
import type { components } from "@/types/api-generated";

type FleetValuation = components["schemas"]["FleetValuation"];

// Intl joins an amount to its currency with a non-breaking space, so the
// line breaker sees one word and breaks the currency code itself. A regular
// space next to the currency lets it wrap whole while digit groups keep their
// non-breaking separators.
const CURRENCY_SEPARATOR = /(?<!\d)[\u00a0\u202f]|[\u00a0\u202f](?!\d)/g;

function tileMoney(
  value: string | number,
  currency: string | null | undefined,
  lang: string,
): string {
  return formatMoney(value, currency, lang).replace(CURRENCY_SEPARATOR, " ");
}

export function FleetValuationWidget() {
  const { t, i18n } = useTranslation("equipment");
  const currency = useOrganizationCurrency();
  const lang = i18n.language?.substring(0, 2) ?? "en";
  const { data: val, isLoading, isError, error, refetch } = useFleetValuation();

  if (isLoading) return <LoadingSpinner />;
  if (isError)
    return (
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <BarChart3 size={16} />
            {t("valuation.fleet_title", "Fleet Valuation")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <QueryFailure
            error={error}
            message={t("valuation.loadFailed")}
            onRetry={() => void refetch()}
          />
        </CardContent>
      </Card>
    );
  if (!val || (val.asset_count === 0 && val.excluded_count === 0)) return null;

  // Book value and depreciation are conditional: they exist only for the
  // assets configured with a purchase date and a useful life.
  // When nothing is configured the widget shows purchase value alone —
  // a zero would be a claim nobody entered — and when only some assets are
  // configured, the financial columns stay but the unconfigured ones are
  // named and a category with none shows a dash, not 0.00.
  const showFinance = val.depreciable_count > 0;
  const unconfigured = val.asset_count - val.depreciable_count;
  // Their share of the purchase value, which neither of the two financial
  // totals holds: with it the three totals add up.
  const unconfiguredValue =
    Number(val.total_purchase_value) -
    Number(val.total_book_value) -
    Number(val.total_depreciation);

  return (
    // min-w-0 lets the card take the zero-min grid track's width on a phone
    // instead of forcing the track out to the table's min-content.
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <BarChart3 size={16} />
          {t("valuation.fleet_title", "Fleet Valuation")}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {(val.no_status_count ?? 0) > 0 && (
          <div className="text-xs text-on-secondary mb-3">
            <p>
              {t("valuation.no_status_note", { count: val.no_status_count })}
            </p>
            <ul>
              {(val.no_status_assets ?? []).map((asset) => (
                <li key={asset.id}>
                  <Link to={`/equipment/${asset.id}`}>{asset.name}</Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        <ExcludedNotes valuation={val} />
        {showFinance && unconfigured > 0 && (
          <p className="text-xs text-on-muted mb-3">
            {t("valuation.undepreciated_note", {
              count: unconfigured,
              amount: formatMoney(unconfiguredValue, currency, lang),
            })}
          </p>
        )}
        {!showFinance && (
          <p className="text-xs text-on-muted mb-3">
            {t(
              "valuation.depreciation_off_note",
              "Book value and depreciation appear for assets with a purchase date and useful life.",
            )}
          </p>
        )}
        <StatStrip
          className="mb-4"
          items={[
            {
              key: "purchase",
              label: t("valuation.total_purchase", "Purchase Value"),
              value: tileMoney(val.total_purchase_value, currency, lang),
            },
            ...(showFinance
              ? [
                  {
                    key: "book",
                    label: t("valuation.total_book", "Book Value"),
                    value: tileMoney(val.total_book_value, currency, lang),
                    tone: "success" as const,
                  },
                  {
                    key: "depreciation",
                    label: t("valuation.total_depreciation", "Depreciation"),
                    value: tileMoney(val.total_depreciation, currency, lang),
                    tone: "warning" as const,
                  },
                ]
              : []),
          ]}
        />

        {val.by_category.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-on-muted uppercase tracking-wider">
              {t("valuation.by_category", "By Category")}
            </div>
            {/* The card fits the phone; amounts too long for it scroll the
                table inside the card. The cells also carry horizontal
                padding so two right-aligned numbers can never share an edge
                and read as one amount. */}
            {/* `relative` contains the sr-only spans the dash cells carry:
                `sr-only` is absolute, and without a positioned scroller it
                escapes the card and widens the page. */}
            <div className="overflow-x-auto relative">
              <table className="w-full text-xs sm:text-sm">
                <thead>
                  <tr className="text-xs text-on-muted border-b border-border">
                    <th className="text-left py-1 px-1 sm:px-2 first:pl-0">
                      {t("valuation.category", "Category")}
                    </th>
                    <th
                      className={cn(
                        "text-right py-1 px-1 sm:px-2 last:pr-0",
                        // A phone has no room for it beside two amounts;
                        // the count moves under the category's name.
                        showFinance && "hidden sm:table-cell",
                      )}
                    >
                      {/* "Valued", not "Count": this column counts the assets
                          that carry value here — retired, priceless and
                          foreign-currency ones are left out, and the register's
                          count (the categories catalogue) reads higher. */}
                      {t("valuation.countValued", "Valued")}
                    </th>
                    {showFinance && (
                      <>
                        <th className="text-right py-1 px-1 sm:px-2">
                          {t("valuation.book_value", "Book Value")}
                        </th>
                        <th className="text-right py-1 px-1 sm:px-2 last:pr-0">
                          {t("valuation.depreciation", "Depreciation")}
                        </th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {val.by_category.map((cat) => (
                    <tr
                      key={cat.category_name ?? ""}
                      className="border-b border-border/50 last:border-0"
                    >
                      <td className="py-1.5 pl-0 pr-1 sm:pr-2 text-on break-words hyphens-auto">
                        {cat.category_name
                          ? getCategoryLabel(t, {
                              code: cat.category_code,
                              name: cat.category_name,
                            })
                          : t("dashboard.fleet.uncategorised")}
                        {showFinance && (
                          <span className="block text-on-muted sm:hidden">
                            {t("valuation.countValued")}: {cat.asset_count}
                          </span>
                        )}
                      </td>
                      <td
                        className={cn(
                          "py-1.5 px-1 sm:px-2 text-right text-on-secondary tabular-nums",
                          showFinance && "hidden sm:table-cell",
                        )}
                      >
                        {cat.asset_count}
                      </td>
                      {showFinance && (
                        <>
                          <td className="py-1.5 px-1 sm:px-2 text-right font-medium text-on-success tabular-nums">
                            {cat.depreciable_count > 0 ? (
                              formatMoney(cat.book_value, currency, lang)
                            ) : (
                              <NoFigure
                                label={t(
                                  "valuation.not_configured",
                                  "Not configured",
                                )}
                              />
                            )}
                          </td>
                          <td className="py-1.5 pl-1 sm:pl-2 pr-0 text-right text-on-warning tabular-nums">
                            {cat.depreciable_count > 0 ? (
                              formatMoney(cat.depreciation, currency, lang)
                            ) : (
                              <NoFigure
                                label={t(
                                  "valuation.not_configured",
                                  "Not configured",
                                )}
                              />
                            )}
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Why assets are left out of the sum: one line for each reason that holds. */
function ExcludedNotes({ valuation }: { valuation: FleetValuation }) {
  const { t } = useTranslation("equipment");
  const unpriced = valuation.excluded_unpriced_count;
  const foreign = valuation.excluded_currency_count;
  const retired = valuation.excluded_retired_count;
  return (
    <>
      {unpriced > 0 && (
        <p className="text-xs text-on-muted mb-3">
          {t("valuation.excluded_unpriced_note", { count: unpriced })}
        </p>
      )}
      {foreign > 0 && (
        <p className="text-xs text-on-muted mb-3">
          {t("valuation.excluded_currency_note", { count: foreign })}
        </p>
      )}
      {retired > 0 && (
        <p className="text-xs text-on-muted mb-3">
          {t("valuation.excluded_retired_note", { count: retired })}
        </p>
      )}
    </>
  );
}

/** A financial cell with no configuration behind it: a dash on the screen,
 * and a sentence for anyone who cannot see it. */
function NoFigure({ label }: { label: string }) {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{label}</span>
    </>
  );
}
