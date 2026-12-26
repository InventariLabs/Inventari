import { downloadCsv, toCsv } from "@/lib/csv";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { decimalForInput, formatDateTime, toAmount } from "@/utils/formatters";
import { Download } from "lucide-react";
import LoadingSpinner from "@/components/LoadingSpinner";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { StatStrip, StaleRecordNotice } from "@/module-sdk";
import { QueryError } from "@/components/ui/QueryResult";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { isNotFoundError } from "@/lib/errors";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { useStockTakeReport } from "../hooks/useStockTakes";
import { awayLines } from "../awayText";
import { isOut } from "../countField";
import StockTakeAway from "../components/StockTakeAway";
import StockTakeClosedLocations from "../components/StockTakeClosedLocations";
import StockTakePostingNote from "../components/StockTakePostingNote";
import { numberTwins, recordMarks } from "../recordMarks";
import type { StockTakeItem } from "../types/stock-takes";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import type { TranslateFn } from "@/types/i18n";

function sortByAbsDifference(items: StockTakeItem[]): StockTakeItem[] {
  return [...items].sort(
    (a, b) =>
      Math.abs(toAmount(b.difference) ?? 0) -
      Math.abs(toAmount(a.difference) ?? 0),
  );
}

/** Every quantity on this page is an amount *of something* — the same unit
 * the counting card showed when the number was typed, written the way the
 * reader's language writes numbers. */
function withUnit(
  t: TranslateFn,
  quantity: number | string | null | undefined,
  unit: string | null,
  rounding?: string | null,
): string {
  if (quantity == null) return "—";
  return formatQuantityLocalized(t, quantity, unit, rounding) || "—";
}

/** The row of a line in the report. A unit counted away from its record is
 * one line reported twice, so the place is part of the identity. */
const rowKey = (item: StockTakeItem): string =>
  `${item.id}:${item.location_id ?? ""}`;

/** What tells one report row from another of the same product on the same
 * shelf: the lot, the expiry and the record, in the words the counting screen
 * uses. Numbered over the whole report, so a row keeps its number when the
 * discrepancy view hides its siblings. */
function useRowMarks(
  items: StockTakeItem[] | undefined,
): (item: StockTakeItem) => string[] {
  const { t } = useTranslation(["stock_takes"]);
  return useMemo(() => {
    const expiryOf = (item: StockTakeItem) => ({
      effective_expiry_date: item.expiry_date,
    });
    const twinOf = numberTwins(
      (items ?? []).map((item) => ({
        id: rowKey(item),
        key: [
          item.location_id,
          item.item_name,
          ...recordMarks(t, expiryOf(item), item),
        ].join("|"),
        added: item.record_added_at ?? "",
      })),
      (a, b) => a.localeCompare(b),
    );
    return (item) =>
      recordMarks(t, expiryOf(item), item, twinOf.get(rowKey(item)));
  }, [items, t]);
}

export default function StockTakeReportPage() {
  const { t } = useTranslation(["stock_takes", "common"]);
  const tDyn = makeTDynamic(t);
  const { id } = useParams<{ id: string }>();
  const { setHeader } = useModulePageHeader();
  const {
    data: report,
    isLoading,
    isError,
    error,
    refetch,
  } = useStockTakeReport(id);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (!report) {
      // Still a way back. An empty header left this screen with no title, no
      // arrow and, when the request failed, nothing at all to press.
      setHeader({
        title: t("stock_takes:title"),
        backTo: "/inventory/stock-takes",
      });
      return;
    }
    setHeader({
      title: report.stock_take_name,
      subtitle: report.location_name || undefined,
      backTo: "/inventory/stock-takes",
    });
  }, [report, setHeader, t]);

  const discrepancies = useMemo(
    () =>
      sortByAbsDifference([
        // Both kinds of difference belong in the default view: the rows that
        // must be explained, and the rows the tolerance accepted without an
        // explanation. Both stay visible here: a row the tolerance accepted is
        // not a perfect match while its correction sits in the ledger.
        ...(report?.discrepancy_items ?? []),
        ...(report?.tolerated_items ?? []),
        // And the rows nobody counted. They match nothing — they were never
        // looked at — so leaving them out of this view let an empty list
        // claim "every item matched" beside a "Not counted" card.
        ...(report?.all_items ?? []).filter(
          // An asset that is out was not there to be counted.
          (item) => item.counted_quantity == null && !isOut(item),
        ),
      ]),
    [report],
  );
  const marksOf = useRowMarks(report?.all_items);
  const visibleItems = showAll
    ? sortByAbsDifference(report?.all_items ?? [])
    : discrepancies;

  const durationMinutes =
    report?.started_at && report.completed_at
      ? Math.max(
          0,
          Math.round(
            (new Date(report.completed_at).getTime() -
              new Date(report.started_at).getTime()) /
              60000,
          ),
        )
      : null;

  const handleExport = () => {
    if (!report) return;
    // The file lands in a binder as counting evidence, so every row names
    // its unit in the reader's word for it and carries the count's day,
    // storage and starter — the same facts the movements export attaches to
    // each of its rows. Quantities are plain numbers a spreadsheet can add:
    // the reader's decimal mark, no padding zeros, no thousands separator.
    const localMoment = (iso: string | null | undefined) =>
      iso ? formatDateTime(iso) : "";
    const headers = [
      t("report.name"),
      t("item.expected"),
      t("item.counted"),
      t("report.unit"),
      t("report.difference"),
      t("report.location"),
      t("report.record"),
      t("report.reason"),
      t("report.reasonNote"),
      t("report.notes"),
      t("report.storage"),
      t("report.startedAt"),
      t("report.completedAt"),
      t("report.startedBy"),
      t("report.away"),
    ];
    const rows = sortByAbsDifference(report.all_items).map((item) => [
      item.item_name,
      decimalForInput(item.system_quantity, 4),
      decimalForInput(item.counted_quantity, 4),
      unitLabel(t, item.uom_symbol),
      decimalForInput(item.difference, 4),
      item.shelf_location ?? "",
      marksOf(item).join(" · "),
      item.discrepancy_reason_code
        ? tDyn(`reasons.discrepancy.codes.${item.discrepancy_reason_code}`)
        : "",
      item.discrepancy_reason ?? "",
      item.notes ?? "",
      report.location_name ?? "",
      localMoment(report.started_at),
      localMoment(report.completed_at),
      report.started_by_name ?? "",
      awayLines(t, item).join(" · "),
    ]);
    const csv = toCsv([headers, ...rows]);
    downloadCsv(
      csv,
      `${report.stock_take_name.replace(/[^\w-]+/g, "_")}-report.csv`,
    );
  };

  if (isLoading) {
    return <LoadingSpinner />;
  }

  if (isError && !isNotFoundError(error) && !report) {
    return <QueryError error={error} onRetry={refetch} />;
  }

  // This one had no way onwards at all — a sentence in the middle of an
  // empty page, on a route reached from a link somebody else sent.
  if (!report) {
    return (
      <RecordNotFound title={t("notFound")} backTo="/inventory/stock-takes" />
    );
  }

  const summaryCards = [
    {
      key: "perfectMatches",
      value: report.perfect_matches,
      tone: "success",
    },
    {
      key: "toleratedDifferences",
      value: report.tolerated_differences,
      tone: "default",
    },
    { key: "overstock", value: report.overstock, tone: "info" },
    { key: "understock", value: report.understock, tone: "warning" },
    { key: "notCounted", value: report.not_counted, tone: "muted" },
  ] as const;

  return (
    <div className="space-y-6">
      <StaleRecordNotice error={error} onRetry={refetch} />
      {/* When the count was made. The place stands in the page header, which
          drops it on a phone. */}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-on-secondary">
        {report.location_name && (
          <span className="sm:hidden">
            {t("report.storage")}: {report.location_name}
          </span>
        )}
        {report.started_at && (
          <span>
            {t("report.startedAt")}: {formatDateTime(report.started_at)}
          </span>
        )}
        {report.completed_at && (
          <span>
            {t("report.completedAt")}: {formatDateTime(report.completed_at)}
          </span>
        )}
      </div>
      {/* Summary */}
      <StatStrip
        items={[
          ...summaryCards.map((card) => ({
            key: card.key,
            label: tDyn(`report.${card.key}`),
            value: card.value,
            tone: card.tone,
          })),
          {
            key: "duration",
            label: t("report.duration"),
            value:
              durationMinutes !== null
                ? t("report.durationValue", { minutes: durationMinutes })
                : "—",
          },
        ]}
      />

      <StockTakePostingNote report={report} />

      <StockTakeClosedLocations closedLocations={report.closed_locations} />

      {/* Toggle + export */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setShowAll((prev) => !prev)}
        >
          {showAll ? t("report.showDifferencesOnly") : t("report.showAll")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          leftIcon={<Download size={16} />}
          onClick={handleExport}
        >
          {t("report.exportCsv")}
        </Button>
      </div>

      {/* Items */}
      {visibleItems.length === 0 ? (
        <p className="text-sm text-on-muted py-8 text-center">
          {/* A take with no lines holds nothing that matched, tolerance or
              not. "Every item matched" is a claim about lines that exist. */}
          {report.all_items.length === 0
            ? t("report.empty")
            : t("report.noDiscrepancies")}
        </p>
      ) : (
        <div className="space-y-2">
          {visibleItems.map((item) => (
            <Card
              // A unit counted away from its record's location is one line
              // reported twice: the shortage where expected, the surplus
              // where found.
              key={rowKey(item)}
              className="p-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4"
            >
              <div className="flex-1 min-w-0">
                <p className="font-medium text-on break-words">
                  {item.item_name}
                </p>
                {item.shelf_location && (
                  <p className="text-xs text-on-muted">
                    {t("report.location")}: {item.shelf_location}
                  </p>
                )}
                {marksOf(item).length > 0 && (
                  <p className="text-xs text-on-muted">
                    {marksOf(item).join(" • ")}
                  </p>
                )}
                {/* Why the records and the count may part without a
                    difference. */}
                <StockTakeAway line={item} productName={item.item_name ?? ""} />
                {/* The count found the difference; this is the only place
                    that says what made it. Without it the report answers
                    "how much" and never "why", which is the question asked
                    of it. */}
                {/* Which rows were looked at twice, and whether the two
                    looks agreed. A recount that confirms the first number is
                    the strongest thing a stock take can say; one that does
                    not is worth knowing before anybody trusts the figure. */}
                {(item.counts ?? []).length > 1 && (
                  <p className="text-xs text-on-secondary">
                    {(() => {
                      const passes = item.counts ?? [];
                      const first = passes[passes.length - 2].quantity;
                      const second = passes[passes.length - 1].quantity;
                      return t(
                        first === second
                          ? "report.countedTwiceAgreed"
                          : "report.countedTwiceDisagreed",
                        { first, second },
                      );
                    })()}
                  </p>
                )}
                {(item.discrepancy_reason_code || item.notes) && (
                  <p className="text-xs text-on-secondary whitespace-pre-wrap">
                    {item.discrepancy_reason_code
                      ? tDyn(
                          `reasons.discrepancy.codes.${item.discrepancy_reason_code}`,
                        )
                      : ""}
                    {item.discrepancy_reason
                      ? ` — ${item.discrepancy_reason}`
                      : ""}
                    {item.notes && (
                      <>
                        {item.discrepancy_reason_code || item.discrepancy_reason
                          ? " — "
                          : ""}
                        {item.notes}
                      </>
                    )}
                  </p>
                )}
              </div>
              {/* A phone takes the figures on two lines, never a number on
                  one and its unit on the next. */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm sm:shrink-0">
                <span className="text-on-secondary whitespace-nowrap">
                  {t("item.expected")}:{" "}
                  <strong>
                    {withUnit(
                      t,
                      item.system_quantity,
                      item.uom_symbol?.trim() || null,
                      item.uom_rounding,
                    )}
                  </strong>
                </span>
                <span className="text-on-secondary whitespace-nowrap">
                  {t("item.counted")}:{" "}
                  <strong>
                    {withUnit(
                      t,
                      item.counted_quantity,
                      item.uom_symbol?.trim() || null,
                      item.uom_rounding,
                    )}
                  </strong>
                </span>
                {(() => {
                  const difference = toAmount(item.difference);
                  if (difference == null || difference === 0) return null;
                  const unit = item.uom_symbol?.trim() || null;
                  return (
                    <Badge
                      variant={
                        // A difference the tolerance accepted is not a
                        // discrepancy — it asked for no explanation and got
                        // none. Naming it here is what keeps the report
                        // honest about what "perfect" would have hidden.
                        // A surplus is not an error either: it reads as the
                        // Overstock tile above does, a shortfall as Understock.
                        item.is_discrepancy === 0 || difference > 0
                          ? "info"
                          : "warning"
                      }
                      className="text-[10px] whitespace-nowrap"
                    >
                      {item.is_discrepancy === 0 &&
                        `${t("report.withinTolerance")} `}
                      {difference > 0 ? "+" : ""}
                      {withUnit(t, difference, unit, item.uom_rounding)}
                    </Badge>
                  );
                })()}
                {/* Counted: — is easy to read past; this says what the dash
                    is, in the same words as the summary card. */}
                {item.counted_quantity == null && !isOut(item) && (
                  <Badge variant="outline" className="text-[10px]">
                    {t("report.itemNotCounted")}
                  </Badge>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
