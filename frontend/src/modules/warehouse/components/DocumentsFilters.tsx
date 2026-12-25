import { useEffect, useState } from "react";
import { PHONE_QUERY, PhoneListTop, Switch } from "@/module-sdk";
import { DateInput } from "@/components/ui/DateInput";
import { NativeSelect } from "@/components/ui/NativeSelect";
import {
  FilterChip,
  ListControlBar,
  type ListControlBarSecondaryFilter,
} from "@/components/ui/ListControlBar";
import { ScannerReadyHint } from "@/components/ui/ScannerReadyHint";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useScannerInput } from "@/hooks/useScannerInput";
import { DOCUMENT_DISCREPANCY_CODES } from "@/modules/warehouse/discrepancyCodes";
import { DOCUMENT_TYPES } from "@/modules/warehouse/types";
import type {
  DocumentDiscrepancyFilter,
  DocumentStatusFilter,
  DocumentTypeFilter,
  DocumentSortBy,
  DocumentSortOrder,
} from "@/modules/warehouse/hooks/useDocumentsList";

const TYPE_FILTERS: DocumentTypeFilter[] = ["ALL", ...DOCUMENT_TYPES];

const STATUS_OPTIONS: DocumentStatusFilter[] = [
  "ALL",
  "DRAFT",
  "PENDING_APPROVAL",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
];

function DiscrepancyOptions({ t }: { t: (key: string) => string }) {
  return (
    <>
      <option value="ALL">{t("warehouse:filters.allDiscrepancyCodes")}</option>
      {DOCUMENT_DISCREPANCY_CODES.map((code) => (
        <option key={code} value={code}>
          {t(`detail.discrepancyCodes.${code}`)}
        </option>
      ))}
    </>
  );
}

/** Newest and oldest by the document's own date — the date the register, the
 *  period guard and the date filter all read. */
function SortOptions({ t }: { t: (key: string) => string }) {
  return (
    <>
      <option value="document_date_desc">{t("warehouse:sort.newest")}</option>
      <option value="document_date_asc">{t("warehouse:sort.oldest")}</option>
      <option value="number_asc">{t("warehouse:sort.numberAsc")}</option>
      <option value="number_desc">{t("warehouse:sort.numberDesc")}</option>
    </>
  );
}

/** A sort option's value is the column and the direction, joined. */
function parseSort(value: string): [DocumentSortBy, DocumentSortOrder] {
  const parts = value.split("_");
  const order = parts.pop() as DocumentSortOrder;
  return [parts.join("_") as DocumentSortBy, order];
}

/**
 * The same filters below `md`: the search, and one sheet holding the rest and
 * the order (UI_GUIDELINES §14.7).
 */
function DocumentsPhoneTop({
  search,
  setSearch,
  typeFilter,
  setTypeFilter,
  statusFilter,
  setStatusFilter,
  discrepancyFilter,
  setDiscrepancyFilter,
  dateFrom,
  setDateFrom,
  dateTo,
  setDateTo,
  sortBy,
  sortOrder,
  setSortBy,
  setSortOrder,
  moduleFilters = [],
  clearSheetFilters,
  t,
}: DocumentsFiltersProps) {
  const activeCount = [
    typeFilter !== "ALL",
    statusFilter !== "ALL",
    discrepancyFilter !== "ALL",
    dateFrom,
    dateTo,
    ...moduleFilters.map((filter) => filter.active),
  ].filter(Boolean).length;

  return (
    <PhoneListTop
      search={{
        value: search,
        onChange: setSearch,
        placeholder: t("warehouse:searchPlaceholder"),
      }}
      sheet={{
        activeCount,
        onClear: clearSheetFilters,
        children: (
          <>
            <NativeSelect
              id="documents-type-filter"
              label={t("warehouse:filters.type")}
              value={typeFilter}
              onChange={(e) =>
                setTypeFilter(e.target.value as DocumentTypeFilter)
              }
            >
              {TYPE_FILTERS.map((tf) => (
                <option key={tf} value={tf}>
                  {t("types." + tf)}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              id="documents-status-filter"
              label={t("warehouse:filters.status")}
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as DocumentStatusFilter)
              }
            >
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s === "ALL" ? t("warehouse:types.ALL") : t(`status.${s}`)}
                </option>
              ))}
            </NativeSelect>
            {/* One under the other on the narrowest phones, where half the
                sheet cuts a date off. */}
            <div className="field-row grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
              <DateInput
                id="documents-date-from"
                label={t("warehouse:filters.dateFrom")}
                value={dateFrom}
                onChange={setDateFrom}
              />
              <DateInput
                id="documents-date-to"
                label={t("warehouse:filters.dateTo")}
                value={dateTo}
                onChange={setDateTo}
              />
            </div>
            <NativeSelect
              id="documents-discrepancy-filter"
              label={t("warehouse:filters.discrepancyCode")}
              value={discrepancyFilter}
              onChange={(e) =>
                setDiscrepancyFilter(
                  e.target.value as DocumentDiscrepancyFilter,
                )
              }
            >
              <DiscrepancyOptions t={t} />
            </NativeSelect>
            <NativeSelect
              id="documents-sort"
              label={t("common:phoneList.order")}
              value={`${sortBy}_${sortOrder}`}
              onChange={(e) => {
                const [by, order] = parseSort(e.target.value);
                setSortBy(by);
                setSortOrder(order);
              }}
            >
              <SortOptions t={t} />
            </NativeSelect>
            {moduleFilters.length > 0 && (
              <div>
                {moduleFilters.map((filter) => (
                  <Switch
                    key={filter.key}
                    data-testid={`filter-${filter.key}`}
                    label={filter.label}
                    checked={filter.active}
                    onCheckedChange={filter.onToggle}
                  />
                ))}
              </div>
            )}
          </>
        ),
      }}
    />
  );
}

interface DocumentsFiltersProps {
  search: string;
  setSearch: (value: string) => void;
  typeFilter: DocumentTypeFilter;
  setTypeFilter: (value: DocumentTypeFilter) => void;
  statusFilter: DocumentStatusFilter;
  setStatusFilter: (value: DocumentStatusFilter) => void;
  discrepancyFilter: DocumentDiscrepancyFilter;
  setDiscrepancyFilter: (value: DocumentDiscrepancyFilter) => void;
  dateFrom: string;
  setDateFrom: (value: string) => void;
  dateTo: string;
  setDateTo: (value: string) => void;
  sortBy: DocumentSortBy;
  sortOrder: DocumentSortOrder;
  setSortBy: (value: DocumentSortBy) => void;
  setSortOrder: (value: DocumentSortOrder) => void;
  /** The filters enabled modules add; the server answers each. */
  moduleFilters?: ListControlBarSecondaryFilter[];
  /** False while something else on the page reads the scanner. */
  scannerEnabled?: boolean;
  /** The phone sheet's "Clear": every filter it holds and the order. */
  clearSheetFilters: () => void;
  t: (key: string) => string;
}

export function DocumentsFilters(props: DocumentsFiltersProps) {
  const {
    search,
    setSearch,
    typeFilter,
    setTypeFilter,
    statusFilter,
    setStatusFilter,
    discrepancyFilter,
    setDiscrepancyFilter,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    sortBy,
    sortOrder,
    setSortBy,
    setSortOrder,
    moduleFilters = [],
    scannerEnabled = true,
    t,
  } = props;
  const isPhone = useMediaQuery(PHONE_QUERY);
  // The discrepancy and sort selects and the dates fold behind the bar's
  // filter button, with a count of the ones in force.
  const [filtersOpen, setFiltersOpen] = useState(false);
  // A code a hardware scanner reads — a document number, a partner's
  // reference — is a search, wherever the focus is, unless a picking session
  // is open over the page: that scan is the session's.
  useScannerInput(setSearch, { enabled: scannerEnabled });
  const activeFilterCount =
    (discrepancyFilter !== "ALL" ? 1 : 0) +
    (dateFrom ? 1 : 0) +
    (dateTo ? 1 : 0) +
    moduleFilters.filter((filter) => filter.active).length;
  // A narrowed list reopens the row — the reader must see what is filtering
  // the rows they look at.
  const isNarrowed =
    search !== "" ||
    typeFilter !== "ALL" ||
    statusFilter !== "ALL" ||
    discrepancyFilter !== "ALL" ||
    dateFrom !== "" ||
    dateTo !== "" ||
    moduleFilters.some((filter) => filter.active);
  useEffect(() => {
    if (isNarrowed) setFiltersOpen(true);
  }, [isNarrowed]);

  const renderSelectFilters = () => (
    <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
      {/* When the document was written. The register has had this range
          since it was built and the list request has always accepted it;
          only this screen never asked for it, which left "sometime in
          March" as a reason to page through fifty rows. */}
      <div className="flex items-end gap-2">
        <DateInput
          id="documents-date-from"
          label={t("warehouse:filters.dateFrom")}
          value={dateFrom}
          onChange={setDateFrom}
          wrapperClassName="w-36"
          className="text-sm"
        />
        <span className="mb-2 text-on-secondary">–</span>
        <DateInput
          id="documents-date-to"
          label={t("warehouse:filters.dateTo")}
          value={dateTo}
          onChange={setDateTo}
          wrapperClassName="w-36"
          className="text-sm"
        />
      </div>

      <div className="w-full max-w-xs md:w-64">
        <NativeSelect
          id="documents-discrepancy-filter"
          label={t("warehouse:filters.discrepancyCode")}
          value={discrepancyFilter}
          onChange={(event) =>
            setDiscrepancyFilter(
              event.target.value as DocumentDiscrepancyFilter,
            )
          }
        >
          <DiscrepancyOptions t={t} />
        </NativeSelect>
      </div>

      <div className="w-full max-w-xs md:w-64">
        <NativeSelect
          id="documents-sort"
          label={t("warehouse:sort.label")}
          value={`${sortBy}_${sortOrder}`}
          onChange={(e) => {
            const [by, order] = parseSort(e.target.value);
            setSortBy(by);
            setSortOrder(order);
          }}
        >
          <SortOptions t={t} />
        </NativeSelect>
      </div>

      {/* A module's filters, the same chips History shows them as; each is
          a question the server answers, so the count and the paging stay
          true. */}
      {moduleFilters.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {moduleFilters.map((filter) => (
            <FilterChip key={filter.key} filter={filter} />
          ))}
        </div>
      )}
    </div>
  );

  if (isPhone) return <DocumentsPhoneTop {...props} />;

  return (
    <>
      <div className="space-y-2">
        {/* Two bars: beside the search field the type tabs do not fit, and
            the last of them is cut at the edge. */}
        <ListControlBar
          search={{
            value: search,
            onChange: setSearch,
            placeholder: t("warehouse:searchPlaceholder"),
          }}
          // discrepancy + sort collapse behind the bar's filter
          // button (with active-count) instead of a permanent extra row.
          filterButton={{
            activeCount: activeFilterCount,
            onClick: () => setFiltersOpen((v) => !v),
          }}
        />
        <ListControlBar
          primaryTabs={{
            // Both rows start with "All"; without the captions they read as one
            // filter in two states. The tabs name the type — `types`, which in
            // Polish is "Przyjęcie (PZ)" — because a tab is where a reader picks
            // a kind of work, and "PZ" alone names the code, not the work. The
            // dense register rows keep `typesShort` (see warehouse/types.ts).
            label: t("warehouse:filters.type"),
            value: typeFilter,
            onChange: (value) => setTypeFilter(value as DocumentTypeFilter),
            options: TYPE_FILTERS.map((tf) => ({
              value: tf,
              label: t("types." + tf),
            })),
          }}
          secondaryFiltersLabel={t("warehouse:filters.status")}
          secondaryFilters={STATUS_OPTIONS.map((s) => ({
            key: s,
            label: s === "ALL" ? t("warehouse:types.ALL") : t(`status.${s}`),
            active: statusFilter === s,
            onToggle: () => setStatusFilter(s),
          }))}
        />
        {filtersOpen && <div className="mt-3">{renderSelectFilters()}</div>}
      </div>
      <ScannerReadyHint className="mt-2" />
    </>
  );
}
