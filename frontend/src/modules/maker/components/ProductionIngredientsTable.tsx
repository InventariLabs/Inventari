import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";
import { TriangleAlert } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatMoney, formatUnitPrice } from "@/utils/formatters";
import { FieldRow, LineRow, RecordFrame, useRecordOnPhone } from "@/module-sdk";
import { unitLabel } from "@/lib/i18nHelpers";
import {
  CONSUMPTION_ROUNDING,
  readableAmount,
} from "@/modules/maker/lib/readableAmount";
import { fromLine, type Row } from "@/modules/maker/lib/runLines";
import { heldText } from "@/modules/maker/lib/heldText";
import { LineEstimateNote } from "@/modules/maker/components/LineEstimateNote";
import type {
  CostBreakdownEntry,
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
   * The refusal's own list, by template id: the server's answer, not a forecast
   * of the browser's. Only a draft can have it.
   */
  shortages?: Map<string, ShortageEntry>;
  /**
   * The server's count of blocking ingredients, which completion refuses with.
   * When present, it decides what the banner says.
   */
  shortageCount?: number | null;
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

/** What the section says above its lines, and instead of them. */
function sectionWords(
  t: TFunction<"maker">,
  state: {
    isPlanned: boolean;
    stated: boolean;
    shortCount: number;
    hasRows: boolean;
  },
) {
  const { isPlanned, stated, shortCount, hasRows } = state;
  const title = isPlanned
    ? t("detail.plannedIngredients")
    : t("detail.ingredients");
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
  children,
}: {
  title: string;
  hint: string | null;
  empty: string | null;
  children: ReactNode;
}) {
  return (
    <RecordFrame title={title}>
      {hint && <p className="py-2 text-xs text-on-muted">{hint}</p>}
      {empty && <p className="py-3 text-sm text-on-muted">{empty}</p>}
      {children}
    </RecordFrame>
  );
}

/** Ingredients a production order consumed — or, before it runs, will consume. */
export function ProductionIngredientsTable({
  lines,
  planned,
  isPlanned = false,
  stated = false,
  shortages,
  shortageCount,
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
  const qtyLabel = isPlanned
    ? t("detail.line.qtyPlanned")
    : t("detail.line.qty");
  const readable = (
    qty: string | number | null | undefined,
    unit: string,
    rounding?: string,
  ) => readableAmount(t, qty, unit, rounding);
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
        {short && heldText(t, short) && (
          <div className="text-xs text-on-warning">{heldText(t, short)}</div>
        )}
        {row.shortfall && (
          <div
            className="text-xs text-on-warning"
            data-testid="maker-line-shortfall"
          >
            {t("detail.line.shortfall", {
              quantity: readable(row.shortfall, row.unit, CONSUMPTION_ROUNDING),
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
      >
        {rows.map((row, index) => (
          <LineRow
            key={row.key}
            testId="maker-ingredient-row"
            name={nameOf(row)}
            detail={placesOf(row, shortOf(row, index))}
            amount={readable(row.qty, row.unit, CONSUMPTION_ROUNDING)}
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
            <LineEstimateNote row={row} currency={currency} />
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
                      {readable(row.qty, row.unit, CONSUMPTION_ROUNDING)}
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
                    <LineEstimateNote row={row} currency={currency} />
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
          </div>
        </Card>
      )}
    </div>
  );
}
