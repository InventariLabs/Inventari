import { downloadCsv, toCsv } from "@/lib/csv";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { decimalForInput, formatDateTime, toAmount } from "@/utils/formatters";
import { Download } from "lucide-react";
import LoadingSpinner from "@/components/LoadingSpinner";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { Button } from "@/components/ui/Button";
import {
  PageActions,
  PHONE_QUERY,
  PhoneList,
  PhoneListTop,
  StaleRecordNotice,
  StatStrip,
  useMediaQuery,
} from "@/module-sdk";
import type { StatItem } from "@/module-sdk";
import {
  ReportFigures,
  ReportTimes,
} from "../components/StockTakeReportFigures";
import {
  ReportLineCard,
  ReportLineRow,
} from "../components/StockTakeReportLine";
import { QueryError } from "@/components/ui/QueryResult";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { isNotFoundError } from "@/lib/errors";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { useStockTakeReport } from "../hooks/useStockTakes";
import { awayLines } from "../awayText";
import { isOut } from "../countField";
import StockTakeClosedLocations from "../components/StockTakeClosedLocations";
import StockTakePostingNote from "../components/StockTakePostingNote";
import { numberTwins, recordMarks } from "../recordMarks";
import type { StockTakeItem } from "../types/stock-takes";
import { unitLabel } from "@/lib/i18nHelpers";

function sortByAbsDifference(items: StockTakeItem[]): StockTakeItem[] {
  return [...items].sort(
    (a, b) =>
      Math.abs(toAmount(b.difference) ?? 0) -
      Math.abs(toAmount(a.difference) ?? 0),
  );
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
  const tDyn = useMemo(() => makeTDynamic(t), [t]);
  const { id } = useParams<{ id: string }>();
  const { setHeader } = useModulePageHeader();
  const {
    data: report,
    isLoading,
    isError,
    error,
    refetch,
  } = useStockTakeReport(id);
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [showAll, setShowAll] = useState(false);

  const marksOf = useRowMarks(report?.all_items);
  const reasonOf = useCallback(
    (item: StockTakeItem) =>
      item.discrepancy_reason_code
        ? tDyn(`reasons.discrepancy.codes.${item.discrepancy_reason_code}`)
        : "",
    [tDyn],
  );

  const handleExport = useCallback(() => {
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
      reasonOf(item),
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
  }, [report, marksOf, reasonOf, t]);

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
      actions: (
        <PageActions
          actions={[
            {
              id: "export",
              label: t("report.exportCsv"),
              icon: <Download size={16} aria-hidden="true" />,
              only: "phone",
              onSelect: handleExport,
            },
          ]}
        />
      ),
    });
  }, [report, setHeader, t, handleExport]);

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
  const stats: StatItem[] = [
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
  ];

  const facts =
    "flex flex-wrap gap-x-3 text-xs text-on-secondary md:gap-x-4 md:gap-y-1 md:text-sm";
  // The place stands in the page header, which drops it on a phone.
  const place = report.location_name && (
    <span className="sm:hidden">
      {t("report.storage")}: {report.location_name}
    </span>
  );
  const outcome = (
    <>
      <StockTakePostingNote report={report} />
      <StockTakeClosedLocations closedLocations={report.closed_locations} />
    </>
  );

  return (
    <div className="space-y-2 md:space-y-6">
      <StaleRecordNotice error={error} onRetry={refetch} />
      {/* A phone keeps only the place and the figures over the rows, as one
          block, so that six rows fit; when and what came of it follow the
          list. */}
      {isPhone ? (
        <div>
          <div className={facts}>{place}</div>
          <ReportFigures items={stats} />
        </div>
      ) : (
        <>
          <div className={facts}>
            {place}
            <ReportTimes report={report} />
          </div>
          <StatStrip items={stats} />
        </>
      )}

      {!isPhone && outcome}

      {isPhone ? (
        <PhoneListTop
          chips={[
            {
              key: "differences",
              label: t("report.differencesChip"),
              active: !showAll,
              onToggle: () => setShowAll(false),
            },
            {
              key: "all",
              label: t("all"),
              active: showAll,
              onToggle: () => setShowAll(true),
            },
          ]}
        />
      ) : (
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
      )}

      {/* Items */}
      {visibleItems.length === 0 ? (
        <p className="text-sm text-on-muted py-8 text-center">
          {/* A take with no lines holds nothing that matched, tolerance or
              not. "Every item matched" is a claim about lines that exist. */}
          {report.all_items.length === 0
            ? t("report.empty")
            : t("report.noDiscrepancies")}
        </p>
      ) : isPhone ? (
        <PhoneList data-testid="report-phone-list">
          {visibleItems.map((item) => (
            <ReportLineRow
              key={rowKey(item)}
              item={item}
              marks={marksOf(item)}
              reason={reasonOf(item)}
              countedPlace={report.location_name}
            />
          ))}
        </PhoneList>
      ) : (
        <div className="space-y-2">
          {visibleItems.map((item) => (
            <ReportLineCard
              key={rowKey(item)}
              item={item}
              marks={marksOf(item)}
              reason={reasonOf(item)}
            />
          ))}
        </div>
      )}
      {isPhone && (
        <>
          <div className={facts}>
            <ReportTimes report={report} />
          </div>
          {outcome}
        </>
      )}
    </div>
  );
}
