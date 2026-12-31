import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";
import { TriangleAlert } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatMoney, formatUnitPrice } from "@/utils/formatters";
import {
  FieldRow,
  LineRow,
  RecordFrame,
  roundHalfUp,
  useRecordOnPhone,
} from "@/module-sdk";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { readableQty } from "@/modules/maker/lib/readableQty";
import { effectsOf } from "@/modules/maker/lib/lineEffects";
import type {
  CostBreakdownEntry,
  PlannedDraw,
  ShortageEntry,
  ProductionOrderLine,
} from "@/modules/maker/types/maker";
import { EmptyState } from "@/components/ui/EmptyState";

interface ProductionIngredientsTableProps {
  lines: ProductionOrderLine[];
  /**
   * What an order that has consumed nothing yet would take, resolved from its
   * own formula as completion will.
   */
  planned?: CostBreakdownEntry[];
  /**
   * Nothing has left stock yet: an empty list then means "not yet", while a
   * finished order's means "nothing".
   */
  isPlanned?: boolean;
  /** A run from ingredients: it takes what was entered, not the formula. */
  stated?: boolean;
  /**
   * The run was cancelled after it took its ingredients: the lines are what it
   * took and cancelling put back.
   */
  returned?: boolean;
  /**
   * The refusal's own list, by template id: the server's answer, not a forecast
   * of the browser's. Only a draft can have it.
   */
  shortages?: Map<string, ShortageEntry>;
  /**
   * The server's count of blocking ingredients, which completion refuses with.
   * When present, it decides what the banner says.
   */
  shortageCount?: number | null;
  /**
   * A closed run's total. Labour and the formula's fixed costs are listed under
   * the lines, so the figures add up to it.
   */
  totalCost?: string | null;
}

interface Row {
  key: string;
  name: string | null;
  id: string;
  qty: string;
  unit: string;
  /** The layer-average rate per unit: "UNIT COST" in both states. */
  unitCost: string | null;
  /** The line's share of the run: "LINE COST" in both states. */
  lineCost: string | null;
  costSource: string | null;
  locationId?: string | null;
  locationName?: string | null;
  /** Draft only: the shelves the run would draw this row from, in draw order,
   * as completion plans it. */
  plannedDraws?: PlannedDraw[];
  /** A closed run recorded after the fact: what the records did not hold. */
  shortfall?: string | null;
  /** The planned standard quantity when the run closed, at the estimate's rate. */
  estimatedQty?: string | null;
  estimatedUnitCost?: string | null;
  /** What the difference between the estimate and the actual came from: the
   * price per unit, or more or less material than the output needed. */
  priceEffect?: number | null;
  qtyEffect?: number | null;
}

function fromLine(line: ProductionOrderLine): Row {
  // An ingredient left out of a run from ingredients cost nothing and has no
  // rate or source.
  const nothingTaken = Number(line.consumed_qty) === 0;
  const priced = line.unit_cost_snapshot !== null;
  return {
    key: line.id,
    name: line.child_template_name ?? null,
    id: line.child_template_id,
    qty: line.consumed_qty,
    unit: line.unit,
    unitCost: line.unit_cost_snapshot,
    lineCost:
      priced || nothingTaken
        ? String(
            // Decimals on the wire, whose product can land on half a grosz:
            // 67.5 g at 0.018 is 1.215, which the server rounds to 1.22, while
            // the floats give 1.2149999…, printed as 1.21.
            roundHalfUp(
              Number(line.unit_cost_snapshot ?? 0) * Number(line.consumed_qty),
            ),
          )
        : null,
    costSource: nothingTaken && !priced ? null : line.cost_source,
    locationId: line.source_location_id,
    locationName: line.source_location_name,
    shortfall: line.shortfall_qty,
    estimatedQty: line.estimated_qty,
    estimatedUnitCost: line.estimated_unit_cost_snapshot,
    ...effectsOf(line),
  };
}

function formatSigned(
  value: number,
  currency: string | null | undefined,
  language: string,
) {
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${formatMoney(value, currency, language)}`;
}

function fromEntry(entry: CostBreakdownEntry, index: number): Row {
  return {
    // A run may take one ingredient on two lines, so the id alone is no key.
    key: `${entry.child_template_id}:${index}`,
    name: entry.child_template_name ?? null,
    id: entry.child_template_id,
    qty: entry.consumed_qty,
    unit: entry.unit,
    unitCost: entry.unit_cost ?? null,
    lineCost: entry.cost ?? null,
    // A planned row names its source only when no stock is left and the figure
    // is what was last paid.
    costSource:
      entry.cost_source === "last_purchase" ? entry.cost_source : null,
    plannedDraws: entry.planned_draws,
  };
}

/**
 * The part of a closed run's total that no ingredient line carries, or null
 * when the lines add up to it. A run closed with its lines summed before
 * rounding can be a grosz off per line, which is not a cost.
 */
function costBeyondLines(
  totalCost: string | null | undefined,
  rows: Row[],
): number | null {
  if (totalCost == null) return null;
  const listed = rows.reduce((sum, row) => sum + Number(row.lineCost ?? 0), 0);
  const rest = roundHalfUp(Number(totalCost) - listed);
  return rest > rows.length * 0.005 ? rest : null;
}

/**
 * The estimate kept when the run closed, where it differs from the cost, and
 * what the difference came from. A run without a stored estimate shows nothing:
 * a zero would read as a perfect guess.
 */
function EstimateNote({
  row,
  currency,
}: {
  row: Row;
  currency: string | null | undefined;
}) {
  const { t, i18n } = useTranslation("maker");
  if (row.estimatedUnitCost == null || row.estimatedQty == null) return null;
  // The product can land on half a grosz: round it as the server does.
  const estimated = roundHalfUp(
    Number(row.estimatedUnitCost) * Number(row.estimatedQty),
  );
  const apart = (value: number | null | undefined): value is number =>
    value != null && Math.abs(value) >= 0.005;
  const differs =
    row.lineCost === null || apart(estimated - Number(row.lineCost));
  const { priceEffect, qtyEffect } = row;
  if (!differs && !apart(priceEffect) && !apart(qtyEffect)) return null;
  const signed = (value: number) =>
    formatSigned(value, currency, i18n.language);
  return (
    <div
      className="text-xs text-on-muted mt-0.5 space-y-0.5"
      data-testid="maker-line-estimate"
    >
      {differs && (
        <div>
          {t("detail.line.estimated", {
            amount: formatMoney(estimated, currency, i18n.language),
          })}
        </div>
      )}
      {apart(priceEffect) && (
        <div data-testid="maker-line-price-effect">
          {t("detail.line.priceEffect", { amount: signed(priceEffect) })}
        </div>
      )}
      {apart(qtyEffect) && (
        <div data-testid="maker-line-qty-effect">
          {t("detail.line.qtyEffect", { amount: signed(qtyEffect) })}
        </div>
      )}
    </div>
  );
}

/** What the section says above its lines, and instead of them. */
function sectionWords(
  t: TFunction<"maker">,
  state: {
    isPlanned: boolean;
    returned: boolean;
    stated: boolean;
    shortCount: number;
    hasRows: boolean;
  },
) {
  const { isPlanned, returned, stated, shortCount, hasRows } = state;
  let title = t("detail.ingredients");
  if (isPlanned) title = t("detail.plannedIngredients");
  else if (returned) title = t("detail.ingredientsReturned");
  let plannedHint: string | null = null;
  if (isPlanned && hasRows) {
    plannedHint =
      shortCount > 0
        ? t("detail.plannedShortageHint", { count: shortCount })
        : t(
            stated
              ? "fromIngredients.plannedHint"
              : "detail.plannedIngredientsHint",
          );
  }
  return {
    title,
    emptyTitle: isPlanned
      ? t("detail.emptyLinesPlanned")
      : t("detail.emptyLines"),
    plannedHint,
  };
}

/** The lines on a phone: rows of one frame, the rest of a line behind a tap. */
function PhoneLines({
  title,
  hint,
  empty,
  otherCost,
  children,
}: {
  title: string;
  hint: string | null;
  empty: string | null;
  otherCost: string | null;
  children: ReactNode;
}) {
  const { t } = useTranslation("maker");
  return (
    <RecordFrame title={title}>
      {hint && <p className="py-2 text-xs text-on-muted">{hint}</p>}
      {empty && <p className="py-3 text-sm text-on-muted">{empty}</p>}
      {children}
      {otherCost !== null && (
        <div data-testid="maker-other-costs-row">
          <LineRow name={t("detail.line.otherCosts")} amount={otherCost} />
        </div>
      )}
    </RecordFrame>
  );
}

/** Ingredients a production order consumed — or, before it runs, will consume. */
export function ProductionIngredientsTable({
  lines,
  planned,
  isPlanned = false,
  returned = false,
  stated = false,
  shortages,
  shortageCount,
  totalCost,
}: ProductionIngredientsTableProps) {
  const { t, i18n } = useTranslation("maker");
  // Only a rate that is not the cost of the stock itself needs a word: how that
  // cost was averaged is nothing a reader can act on.
  const costSourceLabel = (source: string | null) => {
    if (source === null || source === "avco" || source === "fifo") return null;
    if (source === "none") return t("costSource.none");
    if (source === "last_purchase") return t("costSource.last_purchase");
    return source;
  };
  const currency = useOrganizationCurrency();
  const isPhone = useRecordOnPhone();

  const rows: Row[] = isPlanned
    ? (planned ?? []).map(fromEntry)
    : lines.map(fromLine);
  // Read by path: two shelves of one name in different rooms are two places.
  const placeName = useStorageLocationLabels(
    rows.flatMap((row) => [
      row.locationId,
      ...(row.plannedDraws?.map((draw) => draw.location_id) ?? []),
    ]),
  );
  const shortCount = shortageCount ?? shortages?.size ?? 0;
  const otherCost = isPlanned ? null : costBeyondLines(totalCost, rows);
  // A plan has consumed nothing yet, and a run taken back has put its
  // ingredients back.
  let qtyLabel = t("detail.line.qty");
  if (isPlanned) qtyLabel = t("detail.line.qtyPlanned");
  else if (returned) qtyLabel = t("detail.line.qtyReturned");
  // A closed run's consumption is recorded on the line at numeric(12,4) and in
  // the moves ledger at numeric(12,3). The moves table is on the same page, so
  // this one reads at the ledger's scale, or one event would show two numbers.
  const consumptionRounding = "0.001";
  // A small amount reads in the finer unit (18 g of salt, not 0.018 kg).
  const readable = (
    qty: string | number | null | undefined,
    unit: string,
    rounding?: string,
  ) => {
    // Rounded in the unit it is kept in before it turns into the finer one, so
    // 0.9583 kg reads as the 958 g its stock movement says. An amount too small
    // for the movement's scale keeps its own figure.
    const atScale = rounding ? roundHalfUp(Number(qty), 3) : 0;
    const shown = readableQty(atScale || qty, unit);
    return formatQuantityLocalized(
      t,
      shown.qty,
      shown.symbol,
      shown.finer ? undefined : rounding,
    );
  };
  // In the recipe line's unit, as the preview reads: a 20 g ingredient must not
  // turn into one piece of stock.
  const shortBy = (short: ShortageEntry) =>
    readable(short.shortage, short.uom_symbol ?? "");
  // A rate names the unit the ingredient is kept in: one column holds 0.0025
  // per gram beside 23.90 per kilogram.
  const perUnit = (amount: string, row: Row) =>
    row.unit
      ? t("common:priceForAmount.perUnit", {
          price: amount,
          unit: unitLabel(t, row.unit),
          // A phone's column may break before the slash, not between it and the
          // unit, which would leave a lone "g" on a line.
        }).replace("/ ", "/\u00a0")
      : amount;
  // The column header's words, under each figure, for the narrow grid.
  const phoneLabel =
    "sm:hidden text-[10px] uppercase tracking-widest text-on-muted font-medium";
  const { title, emptyTitle, plannedHint } = sectionWords(t, {
    isPlanned,
    returned,
    stated,
    shortCount,
    hasRows: rows.length > 0,
  });
  // Stated once per ingredient, on the last of its rows, where the draw runs
  // out.
  const shortOf = (row: Row, index: number) =>
    isPlanned && !rows.slice(index + 1).some((r) => r.id === row.id)
      ? shortages?.get(row.id)
      : undefined;
  const nameOf = (row: Row) =>
    row.name ?? (
      <span className="font-mono text-xs text-on-muted">{row.id}</span>
    );
  const rateOf = (row: Row) =>
    row.unitCost === null
      ? "—"
      : perUnit(formatUnitPrice(row.unitCost, currency, i18n.language), row);
  const lineCostOf = (row: Row) =>
    row.lineCost === null
      ? "—"
      : formatMoney(row.lineCost, currency, i18n.language);
  /** Where a row's amount came from, or will, and what it lacks. */
  const placesOf = (row: Row, short: ShortageEntry | undefined) =>
    (short || row.shortfall || row.locationId || row.plannedDraws?.length) && (
      <>
        {short && (
          <div
            className="text-xs text-red-600 font-medium"
            data-testid="maker-planned-short"
          >
            <TriangleAlert size={11} className="inline mr-1 -mt-0.5" />
            {short.shortage === null
              ? t("detail.line.unmeasurableShort")
              : `${t("detail.line.shortLabel")} ${shortBy(short)}`}
          </div>
        )}
        {row.shortfall && (
          <div
            className="text-xs text-on-warning"
            data-testid="maker-line-shortfall"
          >
            {t("detail.line.shortfall", {
              quantity: readable(row.shortfall, row.unit, consumptionRounding),
            })}
          </div>
        )}
        {/* The id stays in the tooltip for anyone who needs to trace the row. */}
        {row.locationId && (
          <div className="break-words" title={row.locationId}>
            ←{" "}
            {placeName(row.locationId, row.locationName) ??
              t("detail.line.unknownLocation")}
          </div>
        )}
        {/* The shelves the run will empty, with the closed run's arrow. */}
        {row.plannedDraws?.map((draw) => (
          <div
            key={draw.location_id}
            className="break-words"
            title={draw.location_id}
          >
            ←{" "}
            {placeName(draw.location_id, draw.location_name) ??
              t("detail.line.unknownLocation")}{" "}
            · {readable(draw.quantity, row.unit)}
          </div>
        ))}
      </>
    );

  if (isPhone) {
    return (
      <PhoneLines
        title={title}
        hint={plannedHint}
        empty={rows.length === 0 ? emptyTitle : null}
        otherCost={
          otherCost === null
            ? null
            : formatMoney(otherCost, currency, i18n.language)
        }
      >
        {rows.map((row, index) => (
          <LineRow
            key={row.key}
            testId="maker-ingredient-row"
            name={nameOf(row)}
            detail={placesOf(row, shortOf(row, index))}
            amount={readable(row.qty, row.unit, consumptionRounding)}
            amountDetail={lineCostOf(row)}
          >
            <dl className="text-sm">
              <FieldRow label={t("detail.line.unitCost")}>
                {rateOf(row)}
              </FieldRow>
            </dl>
            {costSourceLabel(row.costSource) && (
              <p className="text-xs text-on-muted">
                {costSourceLabel(row.costSource)}
              </p>
            )}
            <EstimateNote row={row} currency={currency} />
          </LineRow>
        ))}
      </PhoneLines>
    );
  }

  return (
    <div className="space-y-3">
      <h2 className="text-xs uppercase tracking-widest text-on-muted font-medium px-1">
        {title}
      </h2>
      {plannedHint && (
        <p className="text-xs text-on-muted px-1">{plannedHint}</p>
      )}
      {rows.length === 0 ? (
        <EmptyState variant="compact" title={emptyTitle} />
      ) : (
        <Card
          className={isPlanned && shortCount > 0 ? "p-2 border-red-200" : "p-2"}
        >
          {/* A phone reads each ingredient as a card: four columns on 390 px
              leave the name one letter wide. */}
          <div className="divide-y divide-border sm:grid sm:grid-cols-[1fr_auto_auto_auto] sm:gap-x-4">
            <div className="hidden sm:col-span-4 sm:grid sm:grid-cols-subgrid p-3 text-xs uppercase tracking-widest text-on-muted font-medium">
              <span>{t("detail.line.ingredient")}</span>
              <span className="text-right">{qtyLabel}</span>
              {/* "UNIT COST" holds the rate in the closed run and in the draft
                  alike. */}
              <span className="text-right">{t("detail.line.unitCost")}</span>
              <span className="text-right">{t("detail.line.lineCost")}</span>
            </div>
            {rows.map((row, index) => {
              const places = placesOf(row, shortOf(row, index));
              return (
                <div
                  key={row.key}
                  // On a phone the middle column is the widest: a rate carries
                  // its unit, "42.50 USD / kg", which thirds would split over
                  // two lines. None is narrower than an amount with its
                  // currency.
                  className="grid grid-cols-[minmax(min-content,4fr)_minmax(min-content,5fr)_minmax(min-content,4fr)] gap-x-3 gap-y-1.5 sm:col-span-4 sm:grid-cols-subgrid sm:gap-x-4 sm:gap-y-1 p-3 items-start sm:items-center text-sm"
                  data-testid="maker-ingredient-row"
                >
                  <div className="col-span-3 sm:col-span-1 min-w-0 break-words font-medium sm:font-normal text-on">
                    {nameOf(row)}
                  </div>
                  <div className="min-w-0 sm:text-right tabular-nums">
                    <div className={phoneLabel}>{qtyLabel}</div>
                    <div className="font-medium">
                      {readable(row.qty, row.unit, consumptionRounding)}
                    </div>
                  </div>
                  <div className="min-w-0 text-right tabular-nums">
                    <div className={phoneLabel}>
                      {t("detail.line.unitCost")}
                    </div>
                    <div className="font-medium">{rateOf(row)}</div>
                  </div>
                  <div className="min-w-0 text-right tabular-nums">
                    <div className={phoneLabel}>
                      {t("detail.line.lineCost")}
                    </div>
                    <div className="font-medium">{lineCostOf(row)}</div>
                    <EstimateNote row={row} currency={currency} />
                  </div>
                  {places && (
                    <div className="col-span-3 min-w-0 space-y-0.5 text-xs text-on-muted sm:col-span-2 sm:col-start-1 sm:row-start-2 sm:text-right">
                      {places}
                    </div>
                  )}
                  {costSourceLabel(row.costSource) && (
                    <div className="col-span-3 min-w-0 break-words text-xs text-on-muted sm:col-span-1 sm:col-start-3 sm:row-start-2 sm:text-right">
                      {costSourceLabel(row.costSource)}
                    </div>
                  )}
                </div>
              );
            })}
            {otherCost !== null && (
              <div
                className="flex items-center justify-between gap-4 p-3 text-sm text-on sm:col-span-4"
                data-testid="maker-other-costs-row"
              >
                <span className="min-w-0 break-words">
                  {t("detail.line.otherCosts")}
                </span>
                <span className="shrink-0 font-medium tabular-nums">
                  {formatMoney(otherCost, currency, i18n.language)}
                </span>
              </div>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
