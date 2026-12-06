import { useTranslation } from "react-i18next";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";
import { TriangleAlert } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatMoney, formatUnitPrice } from "@/utils/formatters";
import { roundHalfUp } from "@/module-sdk";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { readableQty } from "@/modules/maker/lib/readableQty";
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
  /** The formula's guess when the run closed: the standard quantity for the
   * output that came out, at the rate the estimate gave it. */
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

/**
 * Split the difference between the estimate and the actual into the part
 * that came from a price and the part that came from a quantity.
 *
 * The identity is exact: estimated (rate × standard qty) + price effect +
 * quantity effect = actual (rate × consumed qty). A run that produced less
 * than it planned consumed its full planned ingredients, so the standard
 * quantity for what came out is lower and the extra material reads as a
 * quantity difference; one that produced more reads as a saving there.
 */
function effectsOf(line: ProductionOrderLine): {
  priceEffect: number | null;
  qtyEffect: number | null;
} {
  const estimatedRate = line.estimated_unit_cost_snapshot;
  // With nothing taken there is no price to differ: the whole difference is
  // the quantity.
  const actualRate =
    Number(line.consumed_qty) === 0 ? estimatedRate : line.unit_cost_snapshot;
  if (actualRate === null || estimatedRate === null) {
    return { priceEffect: null, qtyEffect: null };
  }
  const consumed = Number(line.consumed_qty);
  const standardQty =
    line.estimated_qty === null || line.estimated_qty === undefined
      ? null
      : Number(line.estimated_qty);
  return {
    priceEffect: (Number(actualRate) - Number(estimatedRate)) * consumed,
    qtyEffect:
      standardQty === null
        ? null
        : (consumed - standardQty) * Number(estimatedRate),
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

/** Ingredients a production order consumed — or, before it runs, will consume. */
export function ProductionIngredientsTable({
  lines,
  planned,
  isPlanned = false,
  returned = false,
  stated = false,
  shortages,
  shortageCount,
}: ProductionIngredientsTableProps) {
  const { t, i18n } = useTranslation("maker");
  // A draft is costed off the average of the layers on the shelf; a closed
  // run carries what the layers it drained actually cost. Two different
  // things, two words — and neither is the raw identifier off the wire.
  const costSourceLabel = (source: string) =>
    source === "avco"
      ? t("costSource.avco")
      : source === "fifo"
        ? t("costSource.fifo")
        : source === "none"
          ? t("costSource.none")
          : source === "last_purchase"
            ? t("costSource.last_purchase")
            : source;
  const currency = useOrganizationCurrency();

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
  // The consumption a closed run wrote is recorded twice: on the line at
  // numeric(12,4) and in the moves ledger at numeric(12,3). The moves table
  // sits on the same page, so printing the line's fourth decimal read as two
  // numbers for one event with nothing saying which to trust. The ledger is
  // what the reader compares against: this table reads at the move's scale.
  const consumptionRounding = "0.001";
  // A small amount reads in the finer unit (18 g of salt, not 0.018 kg);
  // its rate stays per the unit it is kept in, and says so beside it.
  const readable = (
    qty: string | number | null | undefined,
    unit: string,
    rounding?: string,
  ) => {
    const shown = readableQty(qty, unit);
    return formatQuantityLocalized(
      t,
      shown.qty,
      shown.symbol,
      shown.finer ? undefined : rounding,
    );
  };
  // The shortage reads as its row does: in the unit the ingredient is kept
  // in, whatever the recipe line is written in.
  const shortBy = (short: ShortageEntry) => {
    const figures = short.in_stock_unit ?? short;
    return readable(figures.shortage, figures.uom_symbol ?? "");
  };
  const perUnit = (amount: string, row: Row) =>
    readableQty(row.qty, row.unit).finer
      ? `${amount} / ${unitLabel(t, row.unit)}`
      : amount;
  // The column header's words, under each figure, for the phone's card.
  const phoneLabel =
    "sm:hidden text-[10px] uppercase tracking-widest text-on-muted font-medium";

  return (
    <div className="space-y-3">
      <h2 className="text-xs uppercase tracking-widest text-on-muted font-medium px-1">
        {isPlanned
          ? t("detail.plannedIngredients")
          : returned
            ? t("detail.ingredientsReturned")
            : t("detail.ingredients")}
      </h2>
      {isPlanned && rows.length > 0 && (
        <p className="text-xs text-on-muted px-1">
          {shortCount > 0
            ? t("detail.plannedShortageHint", { count: shortCount })
            : t(
                stated
                  ? "fromIngredients.plannedHint"
                  : "detail.plannedIngredientsHint",
              )}
        </p>
      )}
      {rows.length === 0 ? (
        <EmptyState
          variant="compact"
          title={
            isPlanned ? t("detail.emptyLinesPlanned") : t("detail.emptyLines")
          }
        />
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
              <span className="text-right">{t("detail.line.qty")}</span>
              {/* Both named, in both states: "UNIT COST" holds the rate in the
                  closed run and in the draft alike, one header, one meaning. */}
              <span className="text-right">{t("detail.line.unitCost")}</span>
              <span className="text-right">{t("detail.line.lineCost")}</span>
            </div>
            {rows.map((row, index) => {
              // The shortage is the ingredient's: stated once, on the row
              // where the draw runs out, when the run takes it on several.
              const short =
                isPlanned && !rows.slice(index + 1).some((r) => r.id === row.id)
                  ? shortages?.get(row.id)
                  : undefined;
              return (
                <div
                  key={row.key}
                  className="grid grid-cols-3 gap-x-3 gap-y-1.5 sm:grid-cols-[1fr_auto_auto_auto] sm:gap-4 p-3 items-start sm:items-center text-sm"
                  data-testid="maker-ingredient-row"
                >
                  <div className="col-span-3 sm:col-span-1 min-w-0 break-words font-medium sm:font-normal sm:truncate text-on">
                    {row.name ?? (
                      <span className="font-mono text-xs text-on-muted">
                        {row.id}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 sm:text-right tabular-nums">
                    <div className={phoneLabel}>{t("detail.line.qty")}</div>
                    <div className="font-medium">
                      {readable(row.qty, row.unit, consumptionRounding)}
                    </div>
                    {short && (
                      <div
                        className="text-xs text-red-600 font-medium mt-0.5"
                        data-testid="maker-planned-short"
                      >
                        <TriangleAlert
                          size={11}
                          className="inline mr-1 -mt-0.5"
                        />
                        {short.shortage === null
                          ? t("detail.line.unmeasurableShort")
                          : `${t("detail.line.shortLabel")} ${shortBy(short)}`}
                      </div>
                    )}
                    {row.shortfall && (
                      <div
                        className="text-xs text-on-warning mt-0.5"
                        data-testid="maker-line-shortfall"
                      >
                        {t("detail.line.shortfall", {
                          quantity: readable(
                            row.shortfall,
                            row.unit,
                            consumptionRounding,
                          ),
                        })}
                      </div>
                    )}
                    {/* The location name, with the id kept in the tooltip for
                        anyone who needs to trace the row. */}
                    {row.locationId && (
                      <div
                        className="text-xs text-on-muted mt-0.5 break-words sm:truncate"
                        title={row.locationId}
                      >
                        ←{" "}
                        {placeName(row.locationId, row.locationName) ??
                          t("detail.line.unknownLocation")}
                      </div>
                    )}
                    {/* The draft's own forecast of that line: which shelves
                        the run will empty, while closing it is still a
                        choice. Same arrow as the closed run's, so the two
                        tables read as one answered question. */}
                    {row.plannedDraws?.map((draw) => (
                      <div
                        key={draw.location_id}
                        className="text-xs text-on-muted mt-0.5 break-words sm:truncate"
                        title={draw.location_id}
                      >
                        ←{" "}
                        {placeName(draw.location_id, draw.location_name) ??
                          t("detail.line.unknownLocation")}{" "}
                        · {readable(draw.quantity, row.unit)}
                      </div>
                    ))}
                  </div>
                  <div className="min-w-0 text-right tabular-nums">
                    <div className={phoneLabel}>
                      {t("detail.line.unitCost")}
                    </div>
                    <div className="font-medium">
                      {row.unitCost === null
                        ? "—"
                        : perUnit(
                            formatUnitPrice(
                              row.unitCost,
                              currency,
                              i18n.language,
                            ),
                            row,
                          )}
                    </div>
                    {row.costSource && (
                      <div className="text-xs text-on-muted uppercase tracking-widest mt-0.5">
                        {costSourceLabel(row.costSource)}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 text-right tabular-nums">
                    <div className={phoneLabel}>
                      {t("detail.line.lineCost")}
                    </div>
                    <div className="font-medium">
                      {row.lineCost === null
                        ? "—"
                        : formatMoney(row.lineCost, currency, i18n.language)}
                    </div>
                    {/* The estimate kept when the run closed, and what the
                        difference came from. Only rows that carry one show
                        it: a run that closed before the estimate was kept
                        has nothing to compare, and an invented zero would
                        read as a perfect guess. */}
                    {row.estimatedUnitCost !== null &&
                      row.estimatedUnitCost !== undefined &&
                      row.estimatedQty !== null &&
                      row.estimatedQty !== undefined && (
                        <div
                          className="text-xs text-on-muted mt-0.5 space-y-0.5"
                          data-testid="maker-line-estimate"
                        >
                          <div>
                            {t("detail.line.estimated", {
                              amount: formatMoney(
                                roundHalfUp(
                                  Number(row.estimatedUnitCost) *
                                    Number(row.estimatedQty),
                                ),
                                currency,
                                i18n.language,
                              ),
                            })}
                          </div>
                          {row.priceEffect !== null &&
                            row.priceEffect !== undefined &&
                            Math.abs(row.priceEffect) >= 0.005 && (
                              <div data-testid="maker-line-price-effect">
                                {t("detail.line.priceEffect", {
                                  amount: formatSigned(
                                    row.priceEffect,
                                    currency,
                                    i18n.language,
                                  ),
                                })}
                              </div>
                            )}
                          {row.qtyEffect !== null &&
                            row.qtyEffect !== undefined &&
                            Math.abs(row.qtyEffect) >= 0.005 && (
                              <div data-testid="maker-line-qty-effect">
                                {t("detail.line.qtyEffect", {
                                  amount: formatSigned(
                                    row.qtyEffect,
                                    currency,
                                    i18n.language,
                                  ),
                                })}
                              </div>
                            )}
                        </div>
                      )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
