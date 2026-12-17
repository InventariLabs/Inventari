import { useId } from "react";
import { TableOrCards } from "@/module-sdk";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { ChevronRight, History } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { QueryError } from "@/components/ui/QueryResult";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useProductionOrders } from "@/modules/maker/hooks/useProduction";
import { ProductionStatusBadge } from "@/modules/maker/components/ProductionStatusBadge";
import type { MakerRecipe } from "@/modules/maker/types/maker";
import { formatDate } from "@/utils/helpers";
import { runDay } from "@/modules/maker/lib/runDay";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatUnitCost } from "@/utils/formatters";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { useResultTerms } from "@/modules/maker/hooks/useResultTerms";
import { CostFigure, CostGapNote } from "@/modules/maker/components/CostFigure";

interface HistoryTabProps {
  recipe: MakerRecipe;
}

/**
 * Past production runs for this formula.
 *
 * Each run is one row, with date, quantities and money in columns of their own
 * rather than three lines of prose inside one button, all at the same size. It is
 * a record list, so it is a table (UI_GUIDELINES §14.1) with one column per
 * question: when, what state, how much was made, what it cost, what it
 * returned. Phones get the same fields as stacked cards.
 */
export function HistoryTab({ recipe }: HistoryTabProps) {
  const currency = useOrganizationCurrency();
  const { t, i18n } = useTranslation("maker");
  const resultTerm = useResultTerms();
  const resultDefinitionId = useId();
  const navigate = useNavigate();

  const { data, isLoading, isError, error, refetch } = useProductionOrders({
    output_template_id: recipe.output_template_id,
    limit: 50,
  });

  const orders = data?.items ?? [];
  // A run's cost per unit and the result beside it are money at the
  // currency's places, keeping the places a rate below a grosz needs.
  const unitCost = (value: string | number | null | undefined) =>
    value === null || value === undefined
      ? "—"
      : formatUnitCost(value, currency, i18n.language);

  if (isLoading) {
    return (
      <Card className="p-4">
        <p className="text-center py-8 text-on-muted text-sm">
          {t("detail.loading")}
        </p>
      </Card>
    );
  }

  // "No runs yet" is a statement about the recipe; a failed read says nothing.
  if (isError) {
    return (
      <Card className="p-4">
        <QueryError error={error} onRetry={() => void refetch()} />
      </Card>
    );
  }

  if (orders.length === 0) {
    return (
      <Card className="p-4">
        <EmptyState
          icon={History}
          title={t("detail.history.title")}
          description={t("detail.history.empty")}
          variant="compact"
        />
      </Card>
    );
  }

  return (
    <Card className="p-4 space-y-3">
      <h3 className="text-xs uppercase tracking-widest text-on-muted font-medium">
        {t("detail.history.title")}
      </h3>
      {/* Above both layouts, so the phone's cards have it too; a header's
          hover title never reached a finger. */}
      <p id={resultDefinitionId} className="text-xs text-on-muted">
        {resultTerm.label}: {resultTerm.definition}
      </p>

      {/* One row per run and one column per question, or on a phone the
          same fields stacked. */}
      <TableOrCards
        below="sm"
        table={
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wide text-on-muted">
                  <th scope="col" className="text-left font-medium py-2 pr-3">
                    {t("detail.history.date")}
                  </th>
                  <th scope="col" className="text-left font-medium py-2 pr-3">
                    {t("detail.history.status")}
                  </th>
                  <th scope="col" className="text-right font-medium py-2 pr-3">
                    {t("detail.history.made")}
                  </th>
                  <th scope="col" className="text-right font-medium py-2 pr-3">
                    {t("detail.history.unitCostColumn")}
                  </th>
                  <th
                    scope="col"
                    className="text-right font-medium py-2 pr-3"
                    aria-describedby={resultDefinitionId}
                  >
                    {t("detail.history.resultColumn", {
                      result: resultTerm.label,
                    })}
                  </th>
                  <th scope="col" className="text-right font-medium py-2 pr-3">
                    {t("detail.history.totalColumn")}
                  </th>
                  <th scope="col" className="w-8">
                    <span className="sr-only">{t("detail.history.open")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => {
                  const uncosted = order.uncosted_ingredients ?? 0;
                  const priced = Number(order.total_cost) > 0 ? 1 : 0;
                  const gapId = `history-cost-gap-row-${order.id}`;
                  return (
                    <tr
                      key={order.id}
                      className="border-t border-border/60 hover:bg-surface-raised/40"
                    >
                      <td className="py-2.5 pr-3 text-on-muted whitespace-nowrap">
                        {formatDate(runDay(order).day)}
                      </td>
                      <td className="py-2.5 pr-3">
                        <ProductionStatusBadge status={order.status} />
                      </td>
                      <td className="py-2.5 pr-3 text-right font-medium text-on tabular-nums">
                        {formatQuantityLocalized(
                          t,
                          order.actual_qty ?? order.planned_qty,
                          order.output_uom_symbol,
                        )}
                        {order.actual_qty !== null &&
                          order.actual_qty !== order.planned_qty && (
                            <span className="text-xs text-on-muted font-normal">
                              {" "}
                              {t(
                                order.planned_is_estimate
                                  ? "fromIngredients.estimateSuffix"
                                  : "detail.card.plannedSuffix",
                                {
                                  qty: formatQuantityLocalized(
                                    t,
                                    order.planned_qty,
                                    order.output_uom_symbol,
                                  ),
                                },
                              )}
                            </span>
                          )}
                      </td>
                      <td className="py-2.5 pr-3 text-right text-on-muted tabular-nums">
                        {/* A rate per unit built from part of a batch total reads
                      as the product's cost, so an unpriced draw withholds
                      it; the note under the total names what is missing. */}
                        {uncosted > 0 ? "—" : unitCost(order.unit_cost)}
                      </td>
                      <td
                        className={`py-2.5 pr-3 text-right tabular-nums ${
                          order.result_per_unit !== null &&
                          Number(order.result_per_unit) < 0
                            ? "text-red-500"
                            : "text-accent-600"
                        }`}
                      >
                        {unitCost(order.result_per_unit)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-medium text-on tabular-nums">
                        <CostFigure
                          value={order.total_cost ?? null}
                          priced={priced}
                          unpriced={uncosted}
                          announce={false}
                          describedBy={gapId}
                        />
                        <CostGapNote
                          id={gapId}
                          priced={priced}
                          unpriced={uncosted}
                          perUnit
                          names={order.uncosted_ingredient_names}
                        />
                      </td>
                      <td className="py-2.5 text-right">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() =>
                            navigate(`/maker/production/${order.id}`)
                          }
                          aria-label={t("detail.history.open")}
                        >
                          <ChevronRight size={16} className="text-on-muted" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        }
        cards={
          <div className="space-y-2">
            {orders.map((order) => {
              const uncosted = order.uncosted_ingredients ?? 0;
              const priced = Number(order.total_cost) > 0 ? 1 : 0;
              const gapId = `history-cost-gap-card-${order.id}`;
              return (
                <div key={order.id} className="space-y-1">
                  <Button
                    size="content"
                    variant="ghost"
                    className="w-full flex flex-col items-stretch gap-2 px-3 py-3 rounded-lg bg-surface-raised/40 border border-border/60 text-left"
                    onClick={() => navigate(`/maker/production/${order.id}`)}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <ProductionStatusBadge status={order.status} />
                      <span className="text-xs text-on-muted">
                        {formatDate(runDay(order).day)}
                      </span>
                    </span>
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-xs text-on-muted">
                        {t("detail.history.made")}
                      </span>
                      <span className="text-sm font-medium text-on tabular-nums">
                        {formatQuantityLocalized(
                          t,
                          order.actual_qty ?? order.planned_qty,
                          order.output_uom_symbol,
                        )}
                      </span>
                    </span>
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-xs text-on-muted">
                        {t("detail.history.unitCostColumn")}
                      </span>
                      <span className="text-sm text-on tabular-nums">
                        {uncosted > 0 ? "—" : unitCost(order.unit_cost)}
                      </span>
                    </span>
                    {order.result_per_unit !== null && (
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-xs text-on-muted">
                          {t("detail.history.resultColumn", {
                            result: resultTerm.label,
                          })}
                        </span>
                        <span
                          className={`text-sm font-medium tabular-nums ${
                            Number(order.result_per_unit) < 0
                              ? "text-red-500"
                              : "text-accent-600"
                          }`}
                        >
                          {unitCost(order.result_per_unit)}
                        </span>
                      </span>
                    )}
                  </Button>
                  {uncosted > 0 && (
                    <CostGapNote
                      id={gapId}
                      priced={priced}
                      unpriced={uncosted}
                      perUnit
                      names={order.uncosted_ingredient_names}
                    />
                  )}
                </div>
              );
            })}
          </div>
        }
      />
    </Card>
  );
}
