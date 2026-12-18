import { RunDayText } from "@/modules/maker/components/RunDayText";
import { useId } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { DuplicateOrderButton } from "./DuplicateOrderButton";
import { Card } from "@/components/ui/Card";
import { Table, Th } from "@/module-sdk";
import { ProductionCoverageBadge } from "@/modules/maker/components/ProductionCoverageBadge";
import { ProductionShortageSignal } from "@/modules/maker/components/ProductionShortageSignal";
import { ProductionStatusBadge } from "@/modules/maker/components/ProductionStatusBadge";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatMoney } from "@/utils/formatters";
import { CostFigure, CostGapNote } from "@/modules/maker/components/CostFigure";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import type { ProductionOrder } from "@/modules/maker/types/maker";
import { useResultTerms } from "@/modules/maker/hooks/useResultTerms";

interface ProductionTableProps {
  orders: ProductionOrder[];
  /** Absent for an account that may not write — the action is then not offered. */
  onDuplicate?: (orderId: string, event: React.MouseEvent) => void;
  isDuplicating: boolean;
  /** What the runs are ordered by, as the list asks for them. */
  sort?: string;
  /** Given, the cost heading is a button that orders the runs by cost. */
  onSortByCost?: () => void;
}

/**
 * Production runs as rows.
 *
 * Same records and same actions as the cards; the table exists because a run
 * is mostly numbers — quantity, cost, result — and columns compare them where
 * a grid of cards cannot.
 */
export function ProductionTable({
  orders,
  onDuplicate,
  isDuplicating,
  sort,
  onSortByCost,
}: ProductionTableProps) {
  const { t, i18n } = useTranslation("maker");
  const resultTerm = useResultTerms();
  const resultDefinitionId = useId();
  const navigate = useNavigate();
  const currency = useOrganizationCurrency();

  // One line per heading — a wrapped "Result" doubles the header band.
  const headerClass = "whitespace-nowrap";

  return (
    <Card className="overflow-hidden">
      <div className="relative overflow-x-auto">
        <Table caption={t("productionList.title")} className="min-w-[720px]">
          <thead>
            <tr>
              <Th className={headerClass}>
                {t("productionList.table.product")}
              </Th>
              <Th className={headerClass}>
                {t("productionList.table.status")}
              </Th>
              <Th className={`${headerClass} text-right`}>
                {t("productionList.table.qty")}
              </Th>
              <Th
                className={`${headerClass} text-right`}
                sort={sort === "cost_desc" ? "desc" : undefined}
                onSort={onSortByCost}
              >
                {t("productionList.card.cost")}
              </Th>
              <Th
                className={`${headerClass} text-right`}
                aria-describedby={resultDefinitionId}
              >
                {resultTerm.label}
              </Th>
              <Th className={headerClass}>{t("productionList.table.date")}</Th>
              <Th>
                <span className="sr-only">
                  {t("productionList.table.actions")}
                </span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {orders.map((order) => {
              const result =
                order.status === "COMPLETED" &&
                order.result_per_unit !== null &&
                order.actual_qty !== null
                  ? Number(order.result_per_unit) * Number(order.actual_qty)
                  : null;
              const made =
                order.status === "COMPLETED" && order.actual_qty != null
                  ? order.actual_qty
                  : null;
              const size = formatQuantityLocalized(
                t,
                made ?? order.planned_qty,
                order.output_uom_symbol,
              );
              return (
                <tr
                  key={order.id}
                  className="border-b border-border last:border-0 hover:bg-surface-muted align-top"
                >
                  <td className="px-4 py-2.5 font-medium text-on">
                    <span className="block truncate max-w-[260px]">
                      {/* The name is the row's one way in — a real link, so
                          Enter, the middle button and "open in a new tab"
                          all reach the order. The row carries no click of its
                          own, which would eat all three. */}
                      <Link
                        to={`/maker/production/${order.id}`}
                        className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background hover:text-accent"
                      >
                        {order.output_template_name ?? (
                          <span className="font-mono text-xs text-on-muted">
                            {order.id.slice(0, 8)}…
                          </span>
                        )}
                      </Link>
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <ProductionStatusBadge status={order.status} />
                    <ProductionCoverageBadge coverage={order.coverage} />
                    {/* The grid card names the blocker; the row the planner
                        scans in a hurry may not say less. */}
                    <ProductionShortageSignal count={order.shortage_count} />
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    {made === null && order.planned_is_estimate
                      ? t("fromIngredients.estimateSummary", { qty: size })
                      : size}
                  </td>
                  <td className="px-4 py-2.5 text-right text-on-secondary tabular-nums max-w-[240px]">
                    {/* A run whose cost is unknown says so instead of
                        printing the zero an unpriced draw adds up to; the
                        note under it names the ingredients to price. */}
                    <div className="whitespace-nowrap">
                      <CostFigure
                        value={order.total_cost ?? null}
                        priced={Number(order.total_cost) > 0 ? 1 : 0}
                        unpriced={
                          order.total_cost == null
                            ? 0
                            : (order.uncosted_ingredients ?? 0)
                        }
                        announce={false}
                        describedBy={`production-row-gap-${order.id}`}
                      />
                    </div>
                    <CostGapNote
                      id={`production-row-gap-${order.id}`}
                      priced={Number(order.total_cost) > 0 ? 1 : 0}
                      unpriced={
                        order.total_cost == null
                          ? 0
                          : (order.uncosted_ingredients ?? 0)
                      }
                      names={order.uncosted_ingredient_names}
                    />
                  </td>
                  <td
                    className={`px-4 py-2.5 text-right font-medium whitespace-nowrap ${
                      result === null
                        ? "text-on-muted"
                        : result >= 0
                          ? "text-accent-600"
                          : "text-red-500"
                    }`}
                  >
                    {result === null
                      ? "—"
                      : formatMoney(result, currency, i18n.language)}
                  </td>
                  <td className="px-4 py-2.5 text-on-muted whitespace-nowrap">
                    <RunDayText order={order} />
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    {/* Pre-0a orders carry no recipe reference — the same
                        rule the card follows: no offer that leads nowhere. */}
                    {order.recipe_id && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          navigate(`/maker/recipes/${order.recipe_id}`)
                        }
                        data-testid="maker-row-view-recipe-button"
                      >
                        {t("productionList.viewRecipe")}
                      </Button>
                    )}
                    {onDuplicate && (
                      <DuplicateOrderButton
                        orderId={order.id}
                        isDuplicating={isDuplicating}
                        onDuplicate={onDuplicate}
                        testId="maker-row-duplicate-button"
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>
      {/* Said under the table, not in a hover title: a title never reaches
          a keyboard or a finger. */}
      <p
        id={resultDefinitionId}
        className="border-t border-border px-4 py-2 text-xs text-on-muted"
      >
        {resultTerm.label}: {resultTerm.definition}
      </p>
    </Card>
  );
}
