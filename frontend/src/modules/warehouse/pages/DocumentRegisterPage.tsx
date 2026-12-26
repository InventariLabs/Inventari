import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import { Link } from "react-router-dom";
import {
  useState,
  useCallback,
  useMemo,
  useEffect,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { downloadBlob } from "@/utils/helpers";
import {
  Download,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  ArrowDownToLine,
  ArrowUpFromLine,
  ArrowLeftRight,
  PackagePlus,
  PackageMinus,
  FileCheck,
  TriangleAlert,
} from "lucide-react";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useFilteredList, useQueuedSearchParams } from "@/module-sdk";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useDocumentProfile } from "@/modules/warehouse/hooks/useDocumentProfile";
import {
  useDocumentRegister,
  useDocumentRegisterRows,
} from "@/modules/warehouse/hooks/useDocuments";
import { documentsApi } from "@/modules/warehouse/api/documents";
import { DOCUMENT_TYPES } from "@/modules/warehouse/types";
import { Button } from "@/components/ui/Button";
import { ScrollRow } from "@/components/ui/ScrollRow";
import { Card } from "@/components/ui/Card";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import { FIELD_LABEL_CLASS } from "@/module-sdk";
import { Badge } from "@/components/ui/Badge";
import { InlineQueryError, QueryError } from "@/components/ui/QueryResult";
import {
  formatMoney,
  formatNumberLocale,
  currencyPlaces,
  formatDate,
  todayIso,
} from "@/utils/formatters";
import { OtherCurrencyNote } from "@/modules/warehouse/components/OtherCurrencyNote";
import { DocumentStatusBadge } from "@/modules/warehouse/components/DocumentStatusBadge";
import type {
  RegisterCurrencyTotal,
  RegisterDirectionTotal,
  RegisterGroup,
  RegisterDocumentRow,
  RegisterParams,
  RegisterResponse,
} from "@/modules/warehouse/types";
import { cn } from "@/lib/utils";
import { TrackingLink } from "@/modules/warehouse/components/shipping/TrackingLink";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";

type GroupByOption = "type" | "partner" | "location" | "month";

/** Rows fetched per page when a group is expanded. */
const ROWS_PER_PAGE = 50;

const GROUP_BY_OPTIONS: GroupByOption[] = [
  "type",
  "partner",
  "location",
  "month",
];

function getTypeIcon(type: string) {
  switch (type) {
    case "IN":
      return <PackagePlus size={14} className="text-accent-600" />;
    case "OUT":
      return <PackageMinus size={14} className="text-red-500" />;
    case "INT":
      return <ArrowLeftRight size={14} className="text-primary-500" />;
    case "INTERNAL_IN":
      return <ArrowDownToLine size={14} className="text-amber-600" />;
    case "INTERNAL_OUT":
      return <ArrowUpFromLine size={14} className="text-violet-600" />;
    case "CORRECTION":
      return <RotateCcw size={14} className="text-orange-500" />;
    default:
      return <FileCheck size={14} className="text-on-secondary" />;
  }
}

function fmt(
  val: string | null | undefined,
  currency?: string,
  locale?: string,
): string {
  // A value with no currency cannot be written as money: formatMoney would
  // answer a bare "0.00 ?", where 's convention is "—" for a missing
  // figure. Guard both, not just the null value.
  if (val == null || !currency) return "—";
  return formatMoney(val, currency, locale);
}

/**
 * An amount whose currency is printed once beside it, not inside it.
 *
 * `fmt` writes the currency the way the language writes money, which in
 * English is the code itself for PLN ("PLN 1,500,000.00"). A mixed-currency
 * line that prefixes that code printed it twice, so the line names the
 * currency once and this writes the figure alone. The currency's own decimal
 * places stay: yen keeps none.
 */
function fmtAmount(
  val: string | null | undefined,
  currency: string | null | undefined,
  locale?: string,
): string {
  if (val == null || !currency) return "—";
  try {
    return formatNumberLocale(val, currencyPlaces(currency, locale), locale);
  } catch {
    // A code the runtime does not know still has to print a figure; two
    // places are the ordinary money shape and never hide the amount.
    return formatNumberLocale(val, 2, locale);
  }
}

/** One currency line in a mixed-currency total. */
function CurrencyTotalRow({
  total,
  lang,
}: {
  total: RegisterCurrencyTotal;
  lang: string;
}) {
  return (
    <div className="flex items-center gap-3 font-mono whitespace-nowrap justify-end">
      <span className="text-[10px] font-medium uppercase text-on-secondary w-8 text-left">
        {total.currency ?? "—"}
      </span>
      <span className="min-w-[5rem] text-right text-on-secondary tabular-nums">
        {fmtAmount(total.total_net, total.currency, lang)}
      </span>
      <span className="min-w-[4rem] text-right text-on-secondary tabular-nums">
        {fmtAmount(total.total_tax, total.currency, lang)}
      </span>
      <span className="min-w-[6rem] text-right font-semibold text-accent-700 tabular-nums">
        {fmtAmount(total.total_gross, total.currency, lang)}
      </span>
    </div>
  );
}

/** Currency buckets that actually carry a figure. */
function valuedBuckets(
  totals: RegisterCurrencyTotal[] | undefined,
): RegisterCurrencyTotal[] {
  return (totals ?? []).filter(
    (total) =>
      total.total_net != null ||
      total.total_tax != null ||
      total.total_gross != null,
  );
}

/** The one bucket carrying figures, when there is exactly one.
 *
 *  A scope can hold documents with no value at all, and they form a bucket of
 *  their own with nothing in it. The server will not add two buckets together,
 *  so the flat totals come back null — and printing that null put an em dash
 *  where the month's total belongs, on the one screen whose whole job is to
 *  prove the amounts. One valued bucket is one currency, whatever else the
 *  scope contains. */
function soleValuedBucket(
  totals: RegisterCurrencyTotal[] | undefined,
): RegisterCurrencyTotal | null {
  const valued = valuedBuckets(totals);
  return valued.length === 1 ? valued[0] : null;
}

/** The sides of a group that carry a figure; one side needs no split. */
function groupDirections(group: RegisterGroup): RegisterDirectionTotal[] {
  return (group.totals_by_direction ?? []).filter(
    (direction) => valuedBuckets(direction.totals_by_currency).length > 0,
  );
}

/** Whether a group prints one line per currency under its total.
 *
 *  A group's currency buckets add both directions, so a group that both
 *  received and issued would print a figure describing neither side; its
 *  direction split already names each side's currency. */
function showsCurrencyLines(group: RegisterGroup): boolean {
  return (
    valuedBuckets(group.totals_by_currency).length > 1 &&
    groupDirections(group).length <= 1
  );
}

/** The name of one side of the window's money. */
function directionName(
  direction: RegisterDirectionTotal["direction"],
  scrap: number,
  t: (key: string) => string,
): string {
  if (direction === "in") return t("register.directionIn");
  if (direction === "out") {
    // A write-off leaves stock, so it sits in this line; say so rather than
    // let the line read as what was sold.
    return scrap > 0
      ? t("register.directionOutWithScrap")
      : t("register.directionOut");
  }
  return t("register.directionOther");
}

/**
 * One summary card's money, split by the side the goods moved.
 *
 * A window over every type adds receipts and issues into one figure, and
 * that figure describes neither. Each side gets its own line under the
 * card's name; a side with no figure is not a line.
 */
function SummaryMoney({
  field,
  directions,
  lang,
  scrap,
  align = "center",
  compact = false,
}: {
  field: "total_net" | "total_tax" | "total_gross";
  directions: RegisterDirectionTotal[];
  lang: string;
  /** Write-offs in the window; they sit in the issues line. */
  scrap: number;
  /** A card centres its lines; a table column lines them up to the right. */
  align?: "center" | "end";
  /** A group header is smaller than a summary card. */
  compact?: boolean;
}) {
  const { t } = useTranslation("warehouse");
  const rows = directions
    .map((direction) => ({
      direction: direction.direction,
      buckets: valuedBuckets(direction.totals_by_currency),
    }))
    .filter((row) => row.buckets.length > 0);
  const manyCurrencies =
    new Set(rows.flatMap((row) => row.buckets.map((bucket) => bucket.currency)))
      .size > 1;
  return (
    <span
      className={cn("flex flex-col gap-0.5", compact ? "text-xs" : "text-sm")}
    >
      {rows.map(({ direction, buckets }) => (
        <span
          key={direction}
          className={cn(
            "flex flex-wrap items-baseline gap-2",
            // A phone's card is too narrow for a side's name beside a large
            // amount: every card puts the name above, not only the ones
            // whose figure happens not to fit.
            align === "end"
              ? "justify-end"
              : "justify-center max-sm:flex-col max-sm:items-center max-sm:gap-0",
          )}
        >
          <span className="text-[10px] font-medium uppercase tracking-wide text-on-secondary">
            {directionName(direction, scrap, t)}
          </span>
          <span className="flex flex-col items-end font-semibold tabular-nums">
            {buckets.map((bucket) => (
              <span key={bucket.currency ?? "none"}>
                {manyCurrencies && bucket.currency ? (
                  <>
                    <span className="text-[10px] font-normal text-on-secondary">
                      {bucket.currency}
                    </span>{" "}
                    {fmtAmount(bucket[field], bucket.currency, lang)}
                  </>
                ) : (
                  fmt(bucket[field], bucket.currency ?? undefined, lang)
                )}
              </span>
            ))}
          </span>
        </span>
      ))}
    </span>
  );
}

/**
 * One group's money in one column: its single figure, or one line per side
 * when both sides are present.
 */
function GroupMoneyValue({
  group,
  field,
  lang,
}: {
  group: RegisterGroup;
  field: "total_net" | "total_tax" | "total_gross";
  lang: string;
}) {
  const directions = groupDirections(group);
  if (directions.length > 1) {
    return (
      <SummaryMoney
        field={field}
        directions={directions}
        lang={lang}
        scrap={0}
        align="end"
        compact
      />
    );
  }
  const sole = soleValuedBucket(group.totals_by_currency);
  const currency = sole?.currency ?? group.currency ?? undefined;
  return <>{fmt(sole ? sole[field] : group[field], currency, lang)}</>;
}

/**
 * The four tiles above the register.
 *
 * One size across the row: a fit for a short string is not a rank. The three
 * money tiles show one line per side of the register when both are present;
 * a chosen type (or a window with only one side) keeps its single figure.
 */
function SummaryCards({
  summary,
  summarySole,
  summaryCurrency,
  directions,
  showDirections,
  lang,
}: {
  summary: RegisterResponse["summary"];
  summarySole: RegisterCurrencyTotal | null;
  summaryCurrency: string | undefined;
  directions: RegisterDirectionTotal[];
  showDirections: boolean;
  lang: string;
}) {
  const { t } = useTranslation("warehouse");

  /** Flat total, or a stacked per-currency list for mixed-currency data.
   *  Documents with no value form a bucket with a null currency and no
   *  amounts; printed as a line of its own it was a lone em dash hanging
   *  over every figure. A bucket that sums to nothing is not a line. */
  const renderTotal = (
    flat: string | null,
    field: "total_net" | "total_tax" | "total_gross",
  ) => {
    const buckets = valuedBuckets(summary.totals_by_currency);
    if (buckets.length > 1) {
      return (
        <span className="flex flex-col gap-1 text-sm">
          {buckets.map((ct) => (
            <span key={ct.currency ?? "none"}>
              {fmt(ct[field], ct.currency ?? undefined, lang)}
            </span>
          ))}
        </span>
      );
    }
    // A register over no documents totals zero — it is not an unknown. The
    // em dash beside a "0" document count read as two answers to the same
    // question. Without a currency the zero has nothing to be denominated
    // in, so `fmt` falls back to the em dash instead of a "0.00 ?" marker.
    return fmt(
      summarySole ? summarySole[field] : (flat ?? "0"),
      summaryCurrency,
      lang,
    );
  };

  const money = (
    field: "total_net" | "total_tax" | "total_gross",
    flat: string | null,
  ) =>
    showDirections ? (
      <SummaryMoney
        field={field}
        directions={directions}
        lang={lang}
        scrap={summary.scrap_documents}
      />
    ) : (
      renderTotal(flat, field)
    );

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      <Card className="p-4 text-center">
        <p className="text-xs text-on-secondary mb-1">
          {t("register.totalDocuments")}
        </p>
        <p className="text-xl font-semibold text-on tabular-nums">
          {summary.total_documents - summary.documents_not_counted}
        </p>
      </Card>
      <Card className="p-4 text-center">
        {/* A write-off is in this sum at what it cost (it is a document of
            the window with a value, and the sum has to equal the rows under
            it), so the label says so rather than leave "Net" to be read as
            receipts less what went out. The split line says it in the issues
            row instead. */}
        <p className="text-xs text-on-secondary mb-1">
          {summary.scrap_documents > 0 && !showDirections
            ? t("register.totalNetWithScrap")
            : t("register.totalNet")}
        </p>
        <p className="text-xl font-semibold text-on tabular-nums">
          {money("total_net", summary.total_net)}
        </p>
      </Card>
      <Card className="p-4 text-center">
        <p className="text-xs text-on-secondary mb-1">
          {t("register.totalTax")}
        </p>
        <p className="text-xl font-semibold text-on tabular-nums">
          {money("total_tax", summary.total_tax)}
        </p>
      </Card>
      <Card className="p-4 text-center">
        <p className="text-xs text-on-secondary mb-1">
          {t("register.totalGross")}
        </p>
        <p className="text-xl font-semibold text-on tabular-nums">
          {money("total_gross", summary.total_gross)}
        </p>
      </Card>
    </div>
  );
}

/**
 * The first day of the reader's own month, as a calendar day.
 *
 * `new Date(y, m, 1).toISOString()` renders that local midnight in UTC, so
 * east of Greenwich the window opened on the last day of the previous month.
 */
function firstOfMonth(): string {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  return `${d.getFullYear()}-${month}-01`;
}

/**
 * What names a row beside its number: the partner, else its places by path,
 * saying which side of the movement each one is. A count moves nothing to or
 * from its place, so that one is named bare.
 */
function useRowSubject(rows: RegisterDocumentRow[]) {
  const { t } = useTranslation("warehouse");
  const placeName = useStorageLocationLabels(
    rows.flatMap((doc) =>
      doc.partner_name ? [] : [doc.source_location_id, doc.target_location_id],
    ),
  );
  return (doc: RegisterDocumentRow) => {
    if (doc.partner_name) return doc.partner_name;
    const from = placeName(doc.source_location_id, doc.source_location_name);
    const to = placeName(doc.target_location_id, doc.target_location_name);
    if (from && to) return `${from} → ${to}`;
    if (doc.type === "ADJUSTMENT") return to || from || "—";
    if (from) return t("register.placeFrom", { location: from });
    if (to) return t("register.placeTo", { location: to });
    return "—";
  };
}

/**
 * What each group is called. A location group is keyed by its place and named
 * by that place's path, looked up for all the groups at once.
 *
 * The grouping is read off the response, not the picker, so a name describes
 * the data on screen and not a grouping still in flight.
 */
function useGroupLabel(data: RegisterResponse | undefined) {
  const { t } = useTranslation("warehouse");
  const { data: profile } = useDocumentProfile();
  const byLocation = data?.group_by === "location";
  const placeName = useStorageLocationLabels(
    byLocation ? data.groups.map((group) => group.key) : [],
  );
  return (group: RegisterGroup) => {
    // A group with no label is the bucket for documents that have nothing to
    // group by; only partner and location can produce one, and each names its
    // own absence. Each key gets its own literal t() call: passing the choice
    // as an argument hides both from the i18n key scanner, which then reports
    // them as orphans.
    if (!group.label) {
      return byLocation
        ? t("register.noLocationGroup")
        : t("register.noPartnerGroup");
    }
    if (byLocation) return placeName(group.key, group.label);
    // one type dictionary — profile override → translated short label →
    // raw code. Group labels are raw type codes when grouped by type.
    return (
      profile?.type_labels?.[group.label] ??
      t(`typesShort.${group.label}`, { defaultValue: group.label })
    );
  };
}

interface GroupRowProps {
  group: RegisterGroup;
  /** The group's name as the reader sees it. */
  label: ReactNode;
  /** The window the group was computed over — rows are paged inside it. */
  window: RegisterParams;
  /** Something in the window was handed to a carrier: rows show carrier
   * and tracking. Left out otherwise, so a register of an organization
   * that never ships carries no two empty columns. */
  shipping: boolean;
}

/**
 * One group amount under its own name.
 *
 * The stacked branch has no column headings to tell net from tax and gross,
 * and three bare numbers in a row read as three versions of the same sum.
 * The label is a micro label, not a heading of its own.
 */
function GroupMoney({
  label,
  value,
  minWidth,
  strong = false,
}: {
  label: string;
  value: ReactNode;
  /** Keeps the three columns lined up between the group header and footer,
   *  as the fixed column widths do on the desktop table. */
  minWidth: string;
  strong?: boolean;
}) {
  return (
    <span className={cn("flex flex-col items-end gap-0.5", minWidth)}>
      <span className="text-[10px] font-sans font-medium uppercase tracking-wide text-on-secondary">
        {label}
      </span>
      <span
        className={cn(
          "tabular-nums",
          strong ? "font-semibold text-accent-700" : "text-on-secondary",
        )}
      >
        {value}
      </span>
    </span>
  );
}

/** A row says its status only when it is not the finished, summed one. */
function UnfinishedStatus({ status }: { status: string }) {
  if (status === "COMPLETED") return null;
  return <DocumentStatusBadge status={status} />;
}

/** How many of a group's documents its money adds up. */
function summedCount(group: RegisterGroup): number {
  return group.document_count - group.documents_not_counted;
}

/** The URL param naming the groups the reader has open, one entry each. */
const OPEN_KEY = "open";

/**
 * Whether a group is open, and the switch; the address remembers it.
 *
 * The groups of a search start open: the reader asked for a document, not for
 * the sum of the group it happens to stand in.
 */
function useOpenGroup(key: string, searching: boolean) {
  const [params, writeParams] = useQueuedSearchParams();
  const [closedInSearch, setClosedInSearch] = useState(false);
  const toggle = () =>
    writeParams((next) => {
      const held = next.getAll(OPEN_KEY);
      next.delete(OPEN_KEY);
      const rest = held.includes(key)
        ? held.filter((other) => other !== key)
        : [...held, key];
      for (const each of rest) next.append(OPEN_KEY, each);
    });
  if (searching) {
    return [!closedInSearch, () => setClosedInSearch((c) => !c)] as const;
  }
  return [params.getAll(OPEN_KEY).includes(key), toggle] as const;
}

/**
 * One group as a collapsed card (mobile) — sums in the header, rows paged
 * under them once the reader opens it.
 */
function GroupRow({
  group,
  label,
  window: windowParams,
  shipping,
}: GroupRowProps) {
  const [open, toggleOpen] = useOpenGroup(
    group.key,
    Boolean(windowParams.number),
  );
  const [page, setPage] = useState(0);
  const { t, i18n } = useTranslation("warehouse");
  // group totals are signed with the currency of the documents
  // they sum — never the organization currency.
  const groupBuckets = valuedBuckets(group.totals_by_currency);
  const showCurrencies = showsCurrencyLines(group);
  const {
    data: rowsPage,
    isError: rowsFailed,
    error: rowsError,
    refetch: refetchRows,
  } = useDocumentRegisterRows(
    useMemo(
      () => ({
        date_from: windowParams.date_from,
        date_to: windowParams.date_to,
        group_key: group.key,
        group_by: windowParams.group_by,
        ...(windowParams.type && { type: windowParams.type }),
        ...(windowParams.partner_id && { partner_id: windowParams.partner_id }),
        ...(windowParams.location_id && {
          location_id: windowParams.location_id,
        }),
        ...(windowParams.number && { number: windowParams.number }),
        offset: open ? page * ROWS_PER_PAGE : 0,
        limit: ROWS_PER_PAGE,
      }),
      [open, page, group.key, windowParams],
    ),
    open,
  );
  // Only fetch when open — a closed group needs no rows.
  const rows = open ? (rowsPage?.items ?? []) : [];
  const rowSubject = useRowSubject(rows);

  return (
    <div className="rounded-lg border border-border overflow-hidden">
      {/* Group header — stacked on phones: three money columns next
          to the label overflowed 390 px and the gross value was clipped. */}
      <Button
        type="button"
        variant="ghost"
        // As tall as its name needs: a path takes a second line on a phone.
        size="content"
        data-testid={`register-group-${group.key}`}
        onClick={toggleOpen}
        className="w-full flex flex-col items-start gap-1 px-4 py-3 bg-surface-raised hover:bg-surface-card transition-colors text-left sm:flex-row sm:items-center sm:justify-between sm:gap-3"
      >
        <div className="flex items-center gap-3 min-w-0 max-w-full">
          {open ? (
            <ChevronDown size={16} className="text-on-secondary shrink-0" />
          ) : (
            <ChevronRight size={16} className="text-on-secondary shrink-0" />
          )}
          {/* Wraps: a path ends with the place's own name. */}
          <span className="font-medium text-on text-sm break-words min-w-0">
            {label}
          </span>
          <Badge variant="outline" className="text-xs">
            {group.document_count}
          </Badge>
        </div>
        <div className="flex items-center gap-3 text-xs text-on-secondary sm:pr-1 font-mono whitespace-nowrap w-full justify-end sm:w-auto">
          <GroupMoney
            label={t("register.totalNet")}
            value={
              <GroupMoneyValue
                group={group}
                field="total_net"
                lang={i18n.language}
              />
            }
            minWidth="min-w-[5rem]"
          />
          <GroupMoney
            label={t("register.totalTax")}
            value={
              <GroupMoneyValue
                group={group}
                field="total_tax"
                lang={i18n.language}
              />
            }
            minWidth="min-w-[4rem]"
          />
          <GroupMoney
            label={t("register.totalGross")}
            value={
              <GroupMoneyValue
                group={group}
                field="total_gross"
                lang={i18n.language}
              />
            }
            minWidth="min-w-[6rem]"
            strong
          />
        </div>
      </Button>

      {/* Document rows */}
      {open && (
        <div className="divide-y divide-border">
          {rowsFailed ? (
            <div className="px-4 py-3">
              <InlineQueryError
                error={rowsError}
                onRetry={() => void refetchRows()}
              />
            </div>
          ) : (
            rows.length === 0 && (
              <p className="text-xs text-on-secondary px-4 py-3">
                {t("register.noDocuments")}
              </p>
            )
          )}
          {rows.map((doc: RegisterDocumentRow) => (
            <Link
              key={doc.id}
              to={`/warehouse/documents/${doc.id}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 hover:bg-surface-raised transition-colors sm:flex-nowrap"
            >
              <span className="shrink-0">{getTypeIcon(doc.type)}</span>
              <span className="font-mono text-xs text-on-secondary sm:w-36 shrink-0 truncate">
                {doc.number}
              </span>
              <UnfinishedStatus status={doc.status} />
              {/* Wraps: a path ends with the shelf's own name. */}
              <span className="text-sm text-on basis-full order-5 break-words min-w-0 sm:order-none sm:basis-auto sm:flex-1">
                {rowSubject(doc)}
              </span>
              <span className="text-xs text-on-secondary shrink-0 ml-auto sm:ml-0">
                {formatDate(doc.date)}
              </span>
              {/* Text, not the tracking link: the whole row is already a
                  link to the document, whose card carries the clickable one. */}
              {shipping && doc.carrier && (
                <span className="text-xs text-on-secondary basis-full order-5 truncate">
                  {doc.tracking_number
                    ? `${doc.carrier} · ${doc.tracking_number}`
                    : doc.carrier}
                </span>
              )}
              <div className="flex items-center gap-3 text-xs font-mono shrink-0 whitespace-nowrap basis-full order-6 justify-end sm:order-none sm:basis-auto">
                <span className="min-w-[5rem] text-right text-on-secondary tabular-nums">
                  {fmt(doc.total_net, doc.currency ?? undefined, i18n.language)}
                </span>
                <span className="min-w-[4rem] text-right text-on-secondary tabular-nums">
                  {fmt(doc.total_tax, doc.currency ?? undefined, i18n.language)}
                </span>
                <span className="min-w-[6rem] text-right text-on tabular-nums">
                  {fmt(
                    doc.total_gross,
                    doc.currency ?? undefined,
                    i18n.language,
                  )}
                </span>
              </div>
            </Link>
          ))}

          {rows.length < group.document_count && (
            <div className="flex items-center justify-end gap-2 px-4 py-2 text-xs">
              <Button
                className="min-h-control-sm md:min-h-0 min-w-touch md:min-w-0"
                type="button"
                variant="outline"
                size="contentSm"
                disabled={page === 0 || rowsPage == null}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                aria-label={t("register.prevPage")}
              >
                <ChevronLeft size={14} />
                {t("register.prevPage")}
              </Button>
              <span className="text-on-secondary tabular-nums">
                {t("register.pageOf", {
                  page: page + 1,
                  total: Math.max(
                    1,
                    Math.ceil(group.document_count / ROWS_PER_PAGE),
                  ),
                })}
              </span>{" "}
              <Button
                className="min-h-control-sm md:min-h-0 min-w-touch md:min-w-0"
                type="button"
                variant="outline"
                size="contentSm"
                disabled={
                  rowsPage == null ||
                  (page + 1) * ROWS_PER_PAGE >= group.document_count
                }
                onClick={() => setPage((p) => p + 1)}
                aria-label={t("register.nextPage")}
              >
                {t("register.nextPage")}
                <ChevronRight size={14} />
              </Button>
            </div>
          )}

          {/* Group footer / sum row */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 bg-surface-raised/50 text-xs">
            <span className="text-on-secondary font-medium uppercase tracking-wide">
              {t("register.groupSum")}
            </span>
            <span className="text-on-secondary">{summedCount(group)}</span>
            <div className="ml-auto flex items-center gap-3 font-mono whitespace-nowrap basis-full justify-end sm:basis-auto">
              <GroupMoney
                label={t("register.totalNet")}
                value={
                  <GroupMoneyValue
                    group={group}
                    field="total_net"
                    lang={i18n.language}
                  />
                }
                minWidth="min-w-[5rem]"
              />
              <GroupMoney
                label={t("register.totalTax")}
                value={
                  <GroupMoneyValue
                    group={group}
                    field="total_tax"
                    lang={i18n.language}
                  />
                }
                minWidth="min-w-[4rem]"
              />
              <GroupMoney
                label={t("register.totalGross")}
                value={
                  <GroupMoneyValue
                    group={group}
                    field="total_gross"
                    lang={i18n.language}
                  />
                }
                minWidth="min-w-[6rem]"
                strong
              />
            </div>
            {showCurrencies && (
              <div className="basis-full flex flex-col gap-1 mt-1">
                {groupBuckets.map((total) => (
                  <CurrencyTotalRow
                    key={total.currency ?? "none"}
                    total={total}
                    lang={i18n.language}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** The register's money columns, in the one order they are read. */
const MONEY_COL = {
  net: "w-32 text-right tabular-nums",
  tax: "w-28 text-right tabular-nums",
  gross: "w-36 text-right tabular-nums",
};

/**
 * One group as a `<tbody>` of the register table.
 *
 * The register is a list of records with columns — a type, a number, a
 * partner, a date and three amounts — and it was built from `div`s, so the
 * three amounts on the right of every row carried no heading at all: a reader
 * told net from gross by noticing that one is larger. §14.1, and the reason
 * behind it. Grouping is expressed the way a table expresses it, with a
 * `<tbody>` per group rather than a box per group.
 */
/**
 * One group as a `<tbody>` of the register table.
 *
 * The register is a list of records with columns — a type, a number, a
 * partner, a date and three amounts — and it was built from `div`s, so the
 * three amounts on the right of every row carried no heading at all: a reader
 * told net from gross by noticing that one is larger. §14.1, and the reason
 * behind it. Grouping is expressed the way a table expresses it, with a
 * `<tbody>` per group rather than a box per group.
 *
 * The body sits collapsed: the header carries the sums for the
 * whole window, and opening fetches the group's first page of rows with
 * pagination beneath them.
 */
function GroupTableBody({
  group,
  label,
  window: windowParams,
  shipping,
}: GroupRowProps) {
  const { t, i18n } = useTranslation("warehouse");
  const [open, toggleOpen] = useOpenGroup(
    group.key,
    Boolean(windowParams.number),
  );
  const [page, setPage] = useState(0);

  const groupBuckets = valuedBuckets(group.totals_by_currency);
  const showCurrencies = showsCurrencyLines(group);

  const {
    data: rowsPage,
    isError: rowsFailed,
    error: rowsError,
    refetch: refetchRows,
  } = useDocumentRegisterRows(
    useMemo(
      () => ({
        date_from: windowParams.date_from,
        date_to: windowParams.date_to,
        group_key: group.key,
        group_by: windowParams.group_by,
        ...(windowParams.type && { type: windowParams.type }),
        ...(windowParams.partner_id && { partner_id: windowParams.partner_id }),
        ...(windowParams.location_id && {
          location_id: windowParams.location_id,
        }),
        ...(windowParams.number && { number: windowParams.number }),
        offset: open ? page * ROWS_PER_PAGE : 0,
        limit: ROWS_PER_PAGE,
      }),
      [open, page, group.key, windowParams],
    ),
    open,
  );
  // A closed group needs no rows; only an open one shows what arrived.
  const rows = open ? (rowsPage?.items ?? []) : [];
  const rowSubject = useRowSubject(rows);
  const pageCount = Math.max(
    1,
    Math.ceil(group.document_count / ROWS_PER_PAGE),
  );

  const cell = "px-4 py-2 align-middle border-b border-border";
  // The columns left of the amounts, and the whole row: two more with the
  // carrier and tracking columns.
  const leading = shipping ? 6 : 4;
  const width = leading + 3;

  return (
    <tbody>
      <tr className="bg-surface-raised">
        <th scope="colgroup" colSpan={leading} className="px-4 py-2 text-left">
          {/* eslint-disable-next-line no-restricted-syntax -- a disclosure inside a table heading cell; Button would impose its own height, padding and rounding on a row that has to match the cells beside it */}
          <button
            type="button"
            data-testid={`register-group-${group.key}`}
            onClick={toggleOpen}
            className="flex items-center gap-3 rounded touch:-my-2 touch:min-h-touch focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-expanded={open}
          >
            {open ? (
              <ChevronDown size={16} className="text-on-secondary shrink-0" />
            ) : (
              <ChevronRight size={16} className="text-on-secondary shrink-0" />
            )}
            <span className="text-sm font-semibold text-on">{label}</span>
            <Badge variant="outline">{group.document_count}</Badge>
          </button>
        </th>
        <td className={`${MONEY_COL.net} px-4 py-2 text-xs text-on-secondary`}>
          <GroupMoneyValue
            group={group}
            field="total_net"
            lang={i18n.language}
          />
        </td>
        <td className={`${MONEY_COL.tax} px-4 py-2 text-xs text-on-secondary`}>
          <GroupMoneyValue
            group={group}
            field="total_tax"
            lang={i18n.language}
          />
        </td>
        <td
          className={`${MONEY_COL.gross} px-4 py-2 text-xs font-medium text-on`}
        >
          <GroupMoneyValue
            group={group}
            field="total_gross"
            lang={i18n.language}
          />
        </td>
      </tr>

      {open && rowsFailed && (
        <tr>
          <td colSpan={width} className={cell}>
            <InlineQueryError
              error={rowsError}
              onRetry={() => void refetchRows()}
            />
          </td>
        </tr>
      )}

      {open && !rowsFailed && rows.length === 0 && (
        <tr>
          <td colSpan={width} className={`${cell} text-xs text-on-secondary`}>
            {t("register.noDocuments")}
          </td>
        </tr>
      )}

      {open &&
        rows.map((doc: RegisterDocumentRow) => (
          <tr key={doc.id} className="group hover:bg-surface-raised">
            <td className={`${cell} w-10`}>{getTypeIcon(doc.type)}</td>
            <td className={`${cell} font-mono text-xs text-on-secondary`}>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={`/warehouse/documents/${doc.id}`}
                  className="hover:text-accent-700 hover:underline underline-offset-2"
                >
                  {doc.number}
                </Link>
                <UnfinishedStatus status={doc.status} />
              </div>
            </td>
            <td className={`${cell} text-sm text-on`}>{rowSubject(doc)}</td>
            <td
              className={`${cell} text-xs text-on-secondary whitespace-nowrap`}
            >
              {formatDate(doc.date)}
            </td>
            {shipping && (
              <>
                <td className={`${cell} text-xs text-on-secondary`}>
                  {doc.carrier ?? "—"}
                </td>
                <td className={`${cell} text-xs whitespace-nowrap`}>
                  <TrackingLink
                    trackingNumber={doc.tracking_number}
                    trackingUrl={doc.tracking_url}
                  />
                </td>
              </>
            )}
            <td
              className={`${cell} ${MONEY_COL.net} text-xs text-on-secondary`}
            >
              {fmt(doc.total_net, doc.currency ?? undefined, i18n.language)}
            </td>
            <td
              className={`${cell} ${MONEY_COL.tax} text-xs text-on-secondary`}
            >
              {fmt(doc.total_tax, doc.currency ?? undefined, i18n.language)}
            </td>
            <td className={`${cell} ${MONEY_COL.gross} text-xs text-on`}>
              {fmt(doc.total_gross, doc.currency ?? undefined, i18n.language)}
            </td>
          </tr>
        ))}

      {open && rows.length < group.document_count && (
        <tr>
          <td colSpan={width} className={`${cell} text-xs`}>
            <div className="flex items-center justify-end gap-2">
              {" "}
              <Button
                className="min-h-control-sm md:min-h-0 min-w-touch md:min-w-0"
                type="button"
                variant="outline"
                size="contentSm"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                aria-label={t("register.prevPage")}
              >
                <ChevronLeft size={14} />
                {t("register.prevPage")}
              </Button>
              <span className="text-on-secondary tabular-nums">
                {t("register.pageOf", { page: page + 1, total: pageCount })}
              </span>{" "}
              <Button
                className="min-h-control-sm md:min-h-0 min-w-touch md:min-w-0"
                type="button"
                variant="outline"
                size="contentSm"
                disabled={(page + 1) * ROWS_PER_PAGE >= group.document_count}
                onClick={() => setPage((p) => p + 1)}
                aria-label={t("register.nextPage")}
              >
                {t("register.nextPage")}
                <ChevronRight size={14} />
              </Button>
            </div>
          </td>
        </tr>
      )}

      {open && (
        <tr className="bg-surface-raised/50">
          <td colSpan={leading} className={`${cell} text-xs text-on-secondary`}>
            {t("register.groupSum")} · {summedCount(group)}
          </td>
          <td className={`${cell} ${MONEY_COL.net} text-xs text-on-secondary`}>
            <GroupMoneyValue
              group={group}
              field="total_net"
              lang={i18n.language}
            />
          </td>
          <td className={`${cell} ${MONEY_COL.tax} text-xs text-on-secondary`}>
            <GroupMoneyValue
              group={group}
              field="total_tax"
              lang={i18n.language}
            />
          </td>
          <td
            className={`${cell} ${MONEY_COL.gross} text-xs font-medium text-accent-700`}
          >
            <GroupMoneyValue
              group={group}
              field="total_gross"
              lang={i18n.language}
            />
          </td>
        </tr>
      )}

      {open &&
        showCurrencies &&
        groupBuckets.map((total) => (
          <tr key={total.currency ?? "none"} className="bg-surface-raised/50">
            <td
              colSpan={leading}
              className={`${cell} text-[10px] text-on-secondary`}
            >
              {total.currency ?? "—"}
            </td>
            <td
              className={`${cell} ${MONEY_COL.net} text-xs text-on-secondary`}
            >
              {fmtAmount(total.total_net, total.currency, i18n.language)}
            </td>
            <td
              className={`${cell} ${MONEY_COL.tax} text-xs text-on-secondary`}
            >
              {fmtAmount(total.total_tax, total.currency, i18n.language)}
            </td>
            <td
              className={`${cell} ${MONEY_COL.gross} text-xs font-medium text-accent-700`}
            >
              {fmtAmount(total.total_gross, total.currency, i18n.language)}
            </td>
          </tr>
        ))}
    </tbody>
  );
}

/**
 * What the totals above fold in or leave out, said where they are read: a
 * write-off is in them at what it cost, a document posted without a price is
 * in them for nothing, and a cancelled or unfinished one is only listed.
 */
function TotalsNotes({ summary }: { summary: RegisterResponse["summary"] }) {
  const { t } = useTranslation("warehouse");
  const notCounted = summary.documents_not_counted;
  if (
    summary.scrap_documents === 0 &&
    summary.documents_without_value === 0 &&
    notCounted === 0
  )
    return null;
  return (
    <div className="space-y-1 text-xs text-on-secondary">
      {notCounted > 0 && (
        <p>{t("register.notInTotals", { total: notCounted })}</p>
      )}
      {summary.scrap_documents > 0 && (
        <p>{t("register.includesScrap", { total: summary.scrap_documents })}</p>
      )}
      {summary.documents_without_value > 0 && (
        <p
          role="status"
          className="flex items-start gap-2 text-amber-800 dark:text-amber-300"
        >
          <TriangleAlert size={14} className="mt-0.5 shrink-0" />
          <span>
            {t("register.documentsWithoutValue", {
              total: summary.documents_without_value,
            })}
          </span>
        </p>
      )}
    </div>
  );
}

/** Says that a search by number is not held to the two dates above it. */
function SearchScopeNote({ searching }: { searching: boolean }) {
  const { t } = useTranslation("warehouse");
  if (!searching) return null;
  return (
    <p role="status" className="mt-2 text-xs text-on-secondary">
      {t("register.searchingAllDates")}
    </p>
  );
}

function NothingListed({ searching }: { searching: boolean }) {
  const { t } = useTranslation("warehouse");
  return (
    <Card className="p-8 text-center space-y-3">
      <p className="text-on-secondary text-sm">
        {searching ? t("register.numberNotFound") : t("register.empty")}
      </p>
      {/* A ledger of nothing left the reader on a dead end: no way to the
          documents it would have listed. */}
      <Link
        to="/warehouse/all"
        className="text-sm font-medium text-on-primary hover:underline"
      >
        {t("register.emptyGoToDocuments")}
      </Link>
    </Card>
  );
}

export default function DocumentRegisterPage() {
  const { t, i18n } = useTranslation("warehouse");
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const lang = i18n.language?.substring(0, 2) ?? "en";

  // The window, the type and the grouping live in the address, so Back from a
  // document finds the register as it was left.
  const [today] = useState(todayIso);
  const [monthStart] = useState(firstOfMonth);
  const filters = useFilteredList(
    {
      from: { default: monthStart },
      to: { default: today },
      type: { default: "ALL" },
      group: { default: "type" },
    },
    { urlSearchKey: "number" },
  );
  const number = filters.search.trim();
  const dateFrom = String(filters.values.from);
  const dateTo = String(filters.values.to);
  const typeFilter = String(filters.values.type);
  const groupBy =
    GROUP_BY_OPTIONS.find((option) => option === filters.values.group) ??
    "type";

  const { setHeader } = useModulePageHeader();

  // The register is reached from History's office panel; the module bar no
  // longer names it, so the screen brings its own title.
  useEffect(() => {
    setHeader({
      title: t("register.title"),
      subtitle: t("register.subtitle"),
    });
  }, [setHeader, t]);

  const { data: profile } = useDocumentProfile();

  const params: RegisterParams = useMemo(
    () => ({
      date_from: dateFrom,
      date_to: dateTo,
      ...(typeFilter !== "ALL" && { type: typeFilter }),
      group_by: groupBy,
      ...(number && { number }),
    }),
    [dateFrom, dateTo, typeFilter, groupBy, number],
  );

  const { data, isLoading, isError, error, refetch } =
    useDocumentRegister(params);
  const shipping = Boolean(data?.summary.has_shipments);
  const groupLabel = useGroupLabel(data);
  const summarySole = soleValuedBucket(data?.summary.totals_by_currency);
  // the summary is signed by the currency of the documents it sums.
  const summaryCurrency =
    summarySole?.currency ?? data?.summary.currency ?? undefined;
  // What came in and what went out are two different answers; their split
  // appears only when the window holds both and no type narrows it to one.
  const summaryDirections = (data?.summary.totals_by_direction ?? []).filter(
    (direction) => valuedBuckets(direction.totals_by_currency).length > 0,
  );
  const showDirections = typeFilter === "ALL" && summaryDirections.length > 1;

  const handleCsvExport = useCallback(async () => {
    try {
      const blob = await documentsApi.getRegisterCsv({
        ...params,
        output_format: "csv",
      });
      const name = number ? "search" : `${dateFrom}_${dateTo}`;
      downloadBlob(blob, `register_${name}.csv`);
    } catch (err) {
      // "The user will notice the download didn't happen" is exactly what they
      // will not notice — a browser gives no sign either way.
      toast.error(extractApiError(err, t("register.exportFailed")));
    }
  }, [params, number, dateFrom, dateTo, t]);
  const typeOptions = ["ALL", ...DOCUMENT_TYPES] as const;

  return (
    <div className="space-y-3.5 md:space-y-5">
      {/* Filters bar */}
      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <Input
            type="search"
            label={t("register.number")}
            value={filters.searchInput}
            maxLength={100}
            onChange={(event) => filters.setSearchInput(event.target.value)}
            wrapperClassName="w-full sm:w-48"
          />

          {/* Date range */}
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <DateInput
              label={t("register.dateFrom")}
              value={dateFrom}
              onChange={(e) => filters.setFilter("from", e)}
              disabled={Boolean(number)}
              wrapperClassName="min-w-0 flex-1 sm:w-36 sm:flex-none"
              className="text-sm"
            />
            <span className="text-on-secondary mt-3.5 md:mt-5">–</span>
            <DateInput
              label={t("register.dateTo")}
              value={dateTo}
              onChange={(e) => filters.setFilter("to", e)}
              disabled={Boolean(number)}
              wrapperClassName="min-w-0 flex-1 sm:w-36 sm:flex-none"
              className="text-sm"
            />
          </div>

          {/* Type chips */}
          <div className="min-w-0 max-w-full">
            <p className={cn(FIELD_LABEL_CLASS, "mb-1.5")}>
              {t("register.docType")}
            </p>
            <ScrollRow className="flex gap-1 md:flex-wrap">
              {typeOptions.map((t_opt) => (
                <Button
                  key={t_opt}
                  type="button"
                  variant={typeFilter === t_opt ? "default" : "outline"}
                  aria-pressed={typeFilter === t_opt}
                  data-current={typeFilter === t_opt || undefined}
                  size="sm"
                  onClick={() => filters.setFilter("type", t_opt)}
                  className={cn(
                    // One control height with the date fields beside them on
                    // a desktop, where `sm` alone is a 32 px chip.
                    "shrink-0 px-2.5 md:h-10 touch:min-w-11 rounded-md font-medium transition-colors",
                    typeFilter === t_opt && "border border-primary-600",
                  )}
                >
                  {t_opt === "ALL"
                    ? t("register.all")
                    : (profile?.type_labels?.[t_opt] ??
                      t(`typesShort.${t_opt}`))}
                </Button>
              ))}
            </ScrollRow>
          </div>

          {/* Group by */}
          <div>
            <p className={cn(FIELD_LABEL_CLASS, "mb-1.5")}>
              {t("register.groupBy")}
            </p>
            <div className="flex gap-1">
              {GROUP_BY_OPTIONS.map((opt) => (
                <Button
                  key={opt}
                  type="button"
                  variant={groupBy === opt ? "default" : "outline"}
                  aria-pressed={groupBy === opt}
                  size="sm"
                  onClick={() => filters.setFilter("group", opt)}
                  className={cn(
                    "px-2.5 md:h-10 rounded-md font-medium transition-colors",
                    groupBy === opt && "border border-primary-600",
                  )}
                >
                  {t(`register.groupBy_${opt}`)}
                </Button>
              ))}
            </div>
          </div>

          <div className="ml-auto">
            <Button
              variant="outline"
              leftIcon={<Download size={16} />}
              onClick={handleCsvExport}
              disabled={!data || data.summary.total_documents === 0}
            >
              {t("register.exportCsv")}
            </Button>
          </div>
        </div>
        <SearchScopeNote searching={Boolean(number)} />
      </Card>

      {data && (
        <SummaryCards
          summary={data.summary}
          summarySole={summarySole}
          summaryCurrency={summaryCurrency}
          directions={summaryDirections}
          showDirections={showDirections}
          lang={lang}
        />
      )}

      {data && <TotalsNotes summary={data.summary} />}
      {data && (
        <OtherCurrencyNote
          currencies={valuedBuckets(data.summary.totals_by_currency).map(
            (total) => total.currency,
          )}
        />
      )}

      {/* Groups */}
      {isLoading && (
        <p className="text-sm text-on-secondary text-center py-8">
          {t("register.loading")}
        </p>
      )}
      {isError && (
        <QueryError
          error={error}
          message={t("register.error")}
          onRetry={() => void refetch()}
        />
      )}
      {data && data.groups.length === 0 && (
        <NothingListed searching={Boolean(number)} />
      )}
      {data && data.groups.length > 0 && (
        <>
          {/* One branch in the DOM, not two. `hidden lg:block` would leave
              both here — doubling a register that can run to hundreds of rows
              and making a screen reader walk it twice. The desktop branch is
              a table with a heading per column and a `<tbody>` per group;
              below `lg` the three money columns next to a label overflow
              390px, so §14.1 keeps the stacked branch as it is. */}
          {isDesktop ? (
            <div className="rounded-lg border border-border overflow-hidden">
              <table className="w-full">
                <thead>
                  <tr className="text-xs font-medium uppercase tracking-wider text-on-muted bg-surface">
                    <th scope="col" className="px-4 py-2 text-left" colSpan={2}>
                      {t("register.colDocument")}
                    </th>
                    <th scope="col" className="px-4 py-2 text-left">
                      {t("register.colPartner")}
                    </th>
                    <th scope="col" className="px-4 py-2 text-left">
                      {t("register.colDate")}
                    </th>
                    {shipping && (
                      <>
                        <th scope="col" className="px-4 py-2 text-left">
                          {t("shipping.carrier")}
                        </th>
                        <th scope="col" className="px-4 py-2 text-left">
                          {t("register.colTracking")}
                        </th>
                      </>
                    )}
                    <th scope="col" className={`px-4 py-2 ${MONEY_COL.net}`}>
                      {t("register.totalNet")}
                    </th>
                    <th scope="col" className={`px-4 py-2 ${MONEY_COL.tax}`}>
                      {t("register.totalTax")}
                    </th>
                    <th scope="col" className={`px-4 py-2 ${MONEY_COL.gross}`}>
                      {t("register.totalGross")}
                    </th>
                  </tr>
                </thead>
                {data.groups.map((group: RegisterGroup) => (
                  <GroupTableBody
                    key={group.key}
                    group={group}
                    label={groupLabel(group)}
                    window={params}
                    shipping={shipping}
                  />
                ))}
              </table>
            </div>
          ) : (
            <div className="space-y-2">
              {data.groups.map((group: RegisterGroup) => (
                <GroupRow
                  key={group.key}
                  group={group}
                  label={groupLabel(group)}
                  window={params}
                  shipping={shipping}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
