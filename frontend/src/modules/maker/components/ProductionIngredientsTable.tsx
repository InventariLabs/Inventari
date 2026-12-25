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
  PHONE_QUERY,
  RecordFrame,
  roundHalfUp,
  useMediaQuery,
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
   * What the run would take, for an order that has not consumed anything yet.
   * Resolved from the order's own formula, so it answers the same question
   * completion will ask.
   */
  planned?: CostBreakdownEntry[];
  /**
   * Whether nothing has left stock yet. A draft's empty line list means "not
   * yet", a finished order's means "nothing" — the same table said both.
   */
  isPlanned?: boolean;
  /** A run from ingredients: it takes what was entered, not the formula. */
  stated?: boolean;
  /**
   * Whether the run was cancelled after it took its ingredients: the lines
   * are what it took, and cancelling put them back, so the section is
   * titled for both.
   */
  returned?: boolean;
  /**
   * The refusal's own list, by template id — the server's answer the banner
   * counts, not a forecast the browser made. Only a draft can have it: the
   * numbers on this list stand next to the shortage they explain, rather than
   * waiting for a refusal two clicks later.
   */
  shortages?: Map<string, ShortageEntry>;
  /**
   * The server's count of blocking ingredients — the number completion
   * refuses with. The rows and this count are one verdict; when it is
   * present it decides what the banner says.
   */
  shortageCount?: number | null;
  /**
   * A closed run's total. What it holds beyond the lines is labour and the
   * formula's fixed costs, listed under them so the figures add up to it.
   */
  totalCost?: string | null;
}

interface Row {
  key: string;
  name: string | null;
  id: string;
  qty: string;
  unit: string;
  /** The layer-average rate per unit — "UNIT COST" in both states. */
  unitCost: string | null;
  /** The line's share of the run — "LINE COST" in both states. */
  lineCost: string | null;
  costSource: string | null;
  locationId?: string | null;
  locationName?: string | null;
  /** Draft only: the shelves the run would draw this row from, in draw
   * order — the same plan completion draws by, read before it runs. */
  plannedDraws?: PlannedDraw[];
  /** Closed run recorded after the fact: what the records did not hold. */
  shortfall?: string | null;
  /** The formula's guess when the run closed: the planned standard quantity,
   * at the rate the estimate gave it. */
  estimatedQty?: string | null;
  estimatedUnitCost?: string | null;
  /** What the difference between the estimate and the actual came from: a
   * different price per unit, or more/less material than the output needed. */
  priceEffect?: number | null;
  qtyEffect?: number | null;
}

function fromLine(line: ProductionOrderLine): Row {
  // An ingredient left out of a run from ingredients: nothing was taken, so
  // it cost nothing and there is no rate or source to speak of.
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
            // A rate and a quantity are decimals on the wire, and their
            // product can land on half a grosz: 67.5 g at 0.018 is 1.215,
            // which the server rounds to 1.22. Multiplying the two floats
            // gives 1.2149999…, which the currency's two places read as
            // 1.21 beside the run's own 1.22.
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
    // A planned row names its source only where the figure is not the cost of
    // stock on the shelf: nothing is left, so it is what was last paid.
    costSource:
      entry.cost_source === "last_purchase" ? entry.cost_source : null,
    plannedDraws: entry.planned_draws,
  };
}

/**
 * The part of a closed run's total that no ingredient line carries, or null
 * when the lines already add up to it. A run closed with its lines summed
 * before rounding can be a grosz off per line, which is not a cost.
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
 * The estimate kept when the run closed, where it says something the cost
 * does not, and what the difference came from. A run that closed before the
 * estimate was kept has nothing to compare, and an invented zero would read
 * as a perfect guess.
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
  // A rate and a quantity are decimals on the wire, and their product can land
  // on half a grosz: it is rounded as the server rounds it.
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

/** What the section says above and instead of its lines. */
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
  // Only a rate that is not the cost of the stock itself needs a word under
  // it: how that cost was averaged is nothing a reader can act on.
  const costSourceLabel = (source: string | null) => {
    if (source === null || source === "avco" || source === "fifo") return null;
    if (source === "none") return t("costSource.none");
    if (source === "last_purchase") return t("costSource.last_purchase");
    return source;
  };
  const currency = useOrganizationCurrency();
  const isPhone = useMediaQuery(PHONE_QUERY);

  const rows: Row[] = isPlanned
    ? (planned ?? []).map(fromEntry)
    : lines.map(fromLine);
  // Places read by path: two shelves of one name in different rooms are two
  // places, and the "←" under a line is how a reader tells them apart.
  const placeName = useStorageLocationLabels(
    rows.flatMap((row) => [
      row.locationId,
      ...(row.plannedDraws?.map((draw) => draw.location_id) ?? []),
    ]),
  );
  const shortCount = shortageCount ?? shortages?.size ?? 0;
  const otherCost = isPlanned ? null : costBeyondLines(totalCost, rows);
  // The quantity is named for the run's state: a plan has consumed nothing
  // yet, and a run taken back has put its ingredients back.
  let qtyLabel = t("detail.line.qty");
  if (isPlanned) qtyLabel = t("detail.line.qtyPlanned");
  else if (returned) qtyLabel = t("detail.line.qtyReturned");
  // The consumption a closed run wrote is recorded twice: on the line at
  // numeric(12,4) and in the moves ledger at numeric(12,3). The moves table
  // sits on the same page, so printing the line's fourth decimal read as two
  // numbers for one event with nothing saying which to trust. The ledger is
  // what the reader compares against: this table reads at the move's scale.
  const consumptionRounding = "0.001";
  // A small amount reads in the finer unit (18 g of salt, not 0.018 kg).
  const readable = (
    qty: string | number | null | undefined,
    unit: string,
    rounding?: string,
  ) => {
    // Rounded in the unit it is kept in, before it is turned into the finer
    // one, so 0.9583 kg reads as the 958 g its stock movement says. An amount
    // the movement's scale cannot hold at all keeps its own figure.
    const atScale = rounding ? roundHalfUp(Number(qty), 3) : 0;
    const shown = readableQty(atScale || qty, unit);
    return formatQuantityLocalized(
      t,
      shown.qty,
      shown.symbol,
      shown.finer ? undefined : rounding,
    );
  };
  // The shortage reads in the recipe line's unit, as the preview beside it
  // does: a 20 g ingredient must not turn into one piece of stock.
  const shortBy = (short: ShortageEntry) =>
    readable(short.shortage, short.uom_symbol ?? "");
  // Every rate names the unit it is per, which is the unit the ingredient is
  // kept in: one column holds 0.0025 per gram beside 23.90 per kilogram.
  const perUnit = (amount: string, row: Row) =>
    row.unit
      ? t("common:priceForAmount.perUnit", {
          price: amount,
          unit: unitLabel(t, row.unit),
          // A phone's column breaks before the slash, never between it and
          // the unit, which would leave a lone "g" on a line.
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
  // The shortage is the ingredient's: stated once, on the row where the draw
  // runs out, when the run takes it on several.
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
        {/* The location name, with the id kept in the tooltip for anyone who
            needs to trace the row. */}
        {row.locationId && (
          <div className="break-words" title={row.locationId}>
            ←{" "}
            {placeName(row.locationId, row.locationName) ??
              t("detail.line.unknownLocation")}
          </div>
        )}
        {/* The draft's own forecast of that line: which shelves the run will
            empty, while closing it is still a choice. Same arrow as the closed
            run's, so the two tables read as one answered question. */}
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
          {/* A phone reads each ingredient as a card: the name on a line of
              its own, the three figures under it with their own labels. Four
              columns on 390 px left the name column one letter wide. */}
          <div className="divide-y divide-border">
            <div className="hidden sm:grid grid-cols-[1fr_auto_auto_auto] gap-4 p-3 text-xs uppercase tracking-widest text-on-muted font-medium">
              <span>{t("detail.line.ingredient")}</span>
              <span className="text-right">{qtyLabel}</span>
              {/* Both named, in both states: "UNIT COST" holds the rate in the
                  closed run and in the draft alike, one header, one meaning. */}
              <span className="text-right">{t("detail.line.unitCost")}</span>
              <span className="text-right">{t("detail.line.lineCost")}</span>
            </div>
            {rows.map((row, index) => {
              const places = placesOf(row, shortOf(row, index));
              return (
                <div
                  key={row.key}
                  // On a phone the middle column is the widest: a rate carries its
                  // unit, "42.50 USD / kg", and thirds split it over two lines.
                  // None is narrower than an amount with its currency.
                  className="grid grid-cols-[minmax(min-content,4fr)_minmax(min-content,5fr)_minmax(min-content,4fr)] gap-x-3 gap-y-1.5 sm:grid-cols-[1fr_auto_auto_auto] sm:gap-x-4 sm:gap-y-1 p-3 items-start sm:items-center text-sm"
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
                    <div className="col-span-3 min-w-0 space-y-0.5 text-xs text-on-muted sm:col-span-1 sm:col-start-2 sm:row-start-2 sm:text-right">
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
                className="flex items-center justify-between gap-4 p-3 text-sm text-on"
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
