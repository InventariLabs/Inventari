import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FoldRow, RecordFrame } from "@/module-sdk";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { useUnitPrice } from "@/hooks/useMoney";
import { formatMoney } from "@/utils/formatters";
import { CostFigure } from "@/modules/maker/components/CostFigure";
import { LineEstimateNote } from "@/modules/maker/components/LineEstimateNote";
import { usePerUnit } from "@/modules/maker/hooks/usePerUnit";
import { useResultTerms } from "@/modules/maker/hooks/useResultTerms";
import {
  CONSUMPTION_ROUNDING,
  readableAmount,
} from "@/modules/maker/lib/readableAmount";
import {
  costBeyondLines,
  fromLine,
  unpricedLinesOf,
  type Row,
} from "@/modules/maker/lib/runLines";
import type { ProductionOrder } from "@/modules/maker/types/maker";

const ROW = "col-span-3 grid grid-cols-subgrid items-baseline gap-y-0.5 py-1.5";

/** One amount of the card: what it is on the left, the money in the last column. */
function SumRow({
  label,
  note,
  children,
  tone,
  testId,
}: {
  label: string;
  /** What the amount is made of, under it. */
  note?: string;
  children: ReactNode;
  tone?: string;
  testId?: string;
}) {
  return (
    <div className={ROW} data-testid={testId}>
      <span className="col-span-2 min-w-0 text-on">{label}</span>
      <span
        className={`text-right font-semibold tabular-nums ${tone ?? "text-on"}`}
      >
        {children}
      </span>
      {note && <p className="col-span-3 text-xs text-on-muted">{note}</p>}
    </div>
  );
}

/**
 * What a closed run's total came to, with the ingredients it has no price for
 * named under it.
 */
function useRunTotal(order: ProductionOrder) {
  const lines = order.lines ?? [];
  const unpricedLines = unpricedLinesOf(order);
  const unpriced = unpricedLines.length;
  // A total above zero with no priced ingredient comes from labour and
  // overhead, so it is still a number worth showing.
  const priced = Math.max(
    lines.length - unpriced,
    Number(order.total_cost) > 0 ? 1 : 0,
  );
  const names = unpricedLines
    .map((line) => line.child_template_name)
    .filter(Boolean)
    .join(", ");
  const figure =
    order.total_cost == null ? null : (
      <CostFigure
        value={order.total_cost}
        priced={priced}
        unpriced={unpriced}
        announce={false}
        describedBy="production-total-gap"
      />
    );
  return { figure, unpriced, names };
}

/** Margin or savings on what came out, as it stood when the run closed. */
function ResultRow({ order }: { order: ProductionOrder }) {
  const { i18n } = useTranslation("maker");
  const term = useResultTerms();
  const currency = useOrganizationCurrency();
  const unitPrice = useUnitPrice();
  const perUnitOf = usePerUnit();
  if (order.status !== "COMPLETED" || order.result_per_unit == null)
    return null;
  const perUnit = Number(order.result_per_unit);
  return (
    <SumRow
      label={term.label}
      tone={perUnit >= 0 ? "text-on-success" : "text-on-danger"}
      // Nothing has to be sold yet: the figure takes the recipe's price for
      // every unit that came out.
      note={
        order.reference_price_snapshot == null
          ? term.definition
          : term.ofBatch(
              perUnitOf(
                unitPrice(order.reference_price_snapshot),
                order.output_uom_symbol,
              ),
            )
      }
      testId="maker-run-margin"
    >
      {formatMoney(perUnit * Number(order.actual_qty), currency, i18n.language)}
    </SumRow>
  );
}

/**
 * The part of a closed run's cost whose output left the shelf before it
 * closed, or, when the finish lowered the cost, what that output took above it.
 */
function UnshelvedCostNote({ order }: { order: ProductionOrder }) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  const amount = Number(order.unshelved_cost ?? 0);
  if (amount === 0) return null;
  const shown = formatMoney(Math.abs(amount), currency, i18n.language);
  return (
    <p className="col-span-3 py-1.5 text-xs text-on-warning">
      {amount > 0
        ? t("detail.card.unshelvedCost", { amount: shown })
        : t("detail.card.unshelvedValue", { amount: shown })}
    </p>
  );
}

/** A price that did not come from this stock says where it did come from. */
const SOURCE_KEYS = {
  none: "costSource.none",
  last_purchase: "costSource.last_purchase",
} as const;

function IngredientRow({ row }: { row: Row }) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  const sourceKey =
    row.costSource === "none" || row.costSource === "last_purchase"
      ? SOURCE_KEYS[row.costSource]
      : null;
  const source = sourceKey && t(sourceKey);
  return (
    <div className={ROW} data-testid="maker-ingredient-row">
      <span className="min-w-0 text-on [overflow-wrap:anywhere]">
        {row.name ?? (
          <span className="font-mono text-xs text-on-muted">{row.id}</span>
        )}
      </span>
      <span className="text-right text-on-secondary tabular-nums">
        {readableAmount(t, row.qty, row.unit, CONSUMPTION_ROUNDING)}
      </span>
      <span className="text-right font-semibold text-on tabular-nums">
        {row.lineCost === null
          ? "—"
          : formatMoney(row.lineCost, currency, i18n.language)}
      </span>
      <div className="col-span-3 empty:hidden">
        {source && <p className="text-xs text-on-muted">{source}</p>}
        {row.shortfall && (
          <p
            className="text-xs text-on-warning"
            data-testid="maker-line-shortfall"
          >
            {t("detail.line.shortfall", {
              quantity: readableAmount(
                t,
                row.shortfall,
                row.unit,
                CONSUMPTION_ROUNDING,
              ),
            })}
          </p>
        )}
        <LineEstimateNote row={row} currency={currency} />
      </div>
    </div>
  );
}

/**
 * What went into a closed run and what it cost, each ingredient once. A run
 * taken back or cancelled lists what returned to stock.
 */
export function RunIngredientsCard({
  order,
  isPhone,
}: {
  order: ProductionOrder;
  isPhone: boolean;
}) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  const rows = (order.lines ?? []).map(fromLine);
  const total = useRunTotal(order);
  const returned = order.status !== "COMPLETED";
  // A run cancelled before it took anything has nothing to list.
  if (order.status === "CANCELLED" && rows.length === 0) return null;

  const otherCost = costBeyondLines(order.total_cost, rows);
  const title = returned
    ? t("detail.ingredientsReturned")
    : t("finished.ingredients");
  const body = (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-4 py-2 text-sm">
      {rows.length === 0 && (
        <p className="col-span-3 py-1.5 text-on-muted">
          {t("detail.emptyLines")}
        </p>
      )}
      {rows.map((row) => (
        <IngredientRow key={row.key} row={row} />
      ))}
      {otherCost !== null && (
        <SumRow
          label={t("detail.line.otherCosts")}
          testId="maker-other-costs-row"
        >
          {formatMoney(otherCost, currency, i18n.language)}
        </SumRow>
      )}
      {total.figure && (
        <div className="col-span-3 mt-2 grid grid-cols-subgrid border-t border-border pt-2">
          <SumRow
            label={
              order.status === "REVERSED"
                ? t("detail.card.totalCostUndone")
                : t("finished.total")
            }
            testId="maker-run-total"
          >
            {total.figure}
          </SumRow>
          <ResultRow order={order} />
          {total.unpriced > 0 && (
            <p
              id="production-total-gap"
              className="col-span-3 py-1.5 text-xs text-on-warning"
            >
              {t("detail.card.closedRunCostGap", {
                count: total.unpriced,
                names: total.names,
              })}
            </p>
          )}
          <UnshelvedCostNote order={order} />
        </div>
      )}
    </div>
  );

  if (isPhone) {
    return (
      <RecordFrame>
        <FoldRow
          title={returned ? title : t("finished.ingredientsAndCost")}
          amount={total.figure}
          data-testid="maker-run-ingredients"
        >
          {body}
        </FoldRow>
      </RecordFrame>
    );
  }
  return (
    <RecordFrame title={title} data-testid="maker-run-ingredients">
      {body}
    </RecordFrame>
  );
}
