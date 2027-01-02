import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LayoutGrid, List, Search, X, SlidersHorizontal } from "lucide-react";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/Input";
import { PaginationArrows, type PagingProps } from "@/components/ui/Pagination";
import { ScrollRow } from "@/components/ui/ScrollRow";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/Tabs";

export interface ListControlBarSearchProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** The longest search the list's server accepts. */
  maxLength?: number;
  /** The field takes the focus when the list opens: the reader came to search. */
  autoFocus?: boolean;
}

export interface ListControlBarTabOption {
  value: string;
  label: string;
  icon?: ReactNode;
}

export interface ListControlBarPrimaryTabsProps {
  value: string;
  onChange: (value: string) => void;
  options: ListControlBarTabOption[];
  /**
   * What the row filters by ("Type", "Status"): two unlabelled rows starting with
   * "All" read as one filter.
   */
  label?: string;
  /** From `md:` up, let the tabs break onto another line (`TabsList`). */
  wrap?: boolean;
}

export interface ListControlBarSecondaryFilter {
  key: string;
  label: string;
  active: boolean;
  onToggle: () => void;
}

export interface ListControlBarViewToggleProps {
  mode: "grid" | "list";
  onChange: (mode: "grid" | "list") => void;
}

export interface ListControlBarFilterButtonProps {
  activeCount: number;
  onClick: () => void;
  /**
   * The filters do not apply to this view: the button keeps its room, hidden and
   * unreachable, so the tabs do not move.
   */
  held?: boolean;
}

export interface ListControlBarProps {
  search?: ListControlBarSearchProps;
  primaryTabs?: ListControlBarPrimaryTabsProps;
  secondaryFilters?: ListControlBarSecondaryFilter[];
  /** What the chip row filters by — see `primaryTabs.label`. */
  secondaryFiltersLabel?: string;
  viewToggle?: ListControlBarViewToggleProps;
  filterButton?: ListControlBarFilterButtonProps;
  resultCount?: number;
  resultCountLabel?: string;
  /** The list stopped counting at `resultCount`: it says "more than". */
  resultCountCapped?: boolean;
  /** The list's paging: arrows beside the count, where the row has room. */
  paging?: PagingProps;
  /**
   * Actions at the end of the first row; a node, so a caller can pass e.g. a
   * `<label>` wrapping a file input. Use a fragment for several.
   */
  primaryAction?: ReactNode;
  className?: string;
}

/**
 * Caption naming what a filter row filters by; exported for modules that build
 * their own phone-only filter row.
 */
export function RowLabel({ children }: { children: ReactNode }) {
  return (
    // Centred beside its control, also in a row that lines controls up by
    // their bottoms.
    <span className="shrink-0 self-center text-xs font-medium text-on-muted">
      {children}
    </span>
  );
}

export function SearchField({
  search,
  className,
}: {
  search: ListControlBarSearchProps;
  /** Classes for the input itself — a button joined to it squares its edge. */
  className?: string;
}) {
  const { t } = useTranslation("common");
  const input = useRef<HTMLInputElement>(null);
  const { autoFocus = false } = search;
  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);
  return (
    <Input
      ref={input}
      // A floor width: `flex-1` alone (0% basis) collapsed the field to its icon
      // in a full row. Below `sm:` the row stacks.
      wrapperClassName="min-w-0 flex-1 sm:min-w-56 sm:basis-56"
      className={className}
      data-testid="list-search-input"
      // No visible label, and the placeholder vanishes on typing, so name the
      // field.
      aria-label={search.placeholder ?? t("common:actions.search")}
      enterKeyHint="search"
      value={search.value}
      maxLength={search.maxLength}
      onChange={(e) => search.onChange(e.target.value)}
      placeholder={search.placeholder}
      leftIcon={<Search size={15} className="max-md:size-4" />}
      rightIcon={
        search.value ? (
          <button
            type="button"
            onClick={() => search.onChange("")}
            // The target is 44px for a finger; the icon keeps its size.
            className="flex h-touch w-touch md:h-auto md:w-auto items-center justify-center text-on-muted hover:text-on transition-colors"
            aria-label={t("common:actions.clearSearch")}
          >
            <X size={15} />
          </button>
        ) : undefined
      }
    />
  );
}

function FilterButton({
  button,
  besideTabs,
}: {
  button: ListControlBarFilterButtonProps;
  besideTabs: boolean;
}) {
  const { t } = useTranslation("common");
  const active = button.activeCount > 0;
  return (
    <button
      type="button"
      onClick={button.onClick}
      disabled={button.held}
      aria-hidden={button.held || undefined}
      tabIndex={button.held ? -1 : undefined}
      className={cn(
        "hit-y flex shrink-0 items-center gap-1.5 md:h-10 px-3 rounded-lg border md:text-sm font-medium transition-colors whitespace-nowrap",
        // On a phone as high as what it stands beside: tabs, or buttons.
        besideTabs ? "h-control-sm text-xs" : "h-control text-sm",
        button.held && "invisible",
        // Active: brand tint and border, label in the neutral text token. Brand
        // text on brand tint fails contrast in dark mode, and product profiles
        // repaint `primary-*`.
        active
          ? "border-primary-500 bg-primary-50 text-on font-semibold"
          : "border-border bg-surface-card text-on-secondary hover:text-on",
      )}
    >
      <SlidersHorizontal
        size={15}
        className={besideTabs ? "max-md:size-3.5" : "max-md:size-4"}
      />
      <span>{t("common:actions.filter")}</span>
      {active && (
        <span className="ml-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary-700 dark:bg-primary-800 text-[10px] font-medium text-white">
          {button.activeCount}
        </span>
      )}
    </button>
  );
}

function ViewToggle({ toggle }: { toggle: ListControlBarViewToggleProps }) {
  const { t } = useTranslation("common");
  const modes = [
    {
      mode: "grid" as const,
      Icon: LayoutGrid,
      label: t("common:actions.gridView", "Grid view"),
    },
    {
      mode: "list" as const,
      Icon: List,
      label: t("common:actions.listView", "List view"),
    },
  ];
  return (
    // No border: the inset background already separates the pair from the bar,
    // and every border here competes with the list below it.
    <div className="flex bg-surface-inset rounded-xl p-1 max-md:rounded-lg max-md:p-0 md:touch:p-0">
      {modes.map(({ mode, Icon, label }) => (
        <button
          key={mode}
          type="button"
          onClick={() => toggle.onChange(mode)}
          aria-label={label}
          aria-pressed={toggle.mode === mode}
          className={cn(
            // 44x44 for a finger: the pair sits in a thumb's reach.
            "inline-flex items-center justify-center p-1.5 rounded-lg transition-colors min-h-control min-w-touch md:min-h-0 md:min-w-0",
            toggle.mode === mode
              ? "bg-surface-card shadow-sm text-on"
              : "text-on-muted hover:text-on",
          )}
        >
          <Icon size={16} />
        </button>
      ))}
    </div>
  );
}

/** Sits in the first row without a search field, else in the second. */
function ResultCount({
  count,
  label,
  capped = false,
  paging,
  className,
}: {
  count: number;
  label?: string;
  capped?: boolean;
  paging?: PagingProps;
  className?: string;
}) {
  const { t } = useTranslation("common");
  const number = capped
    ? t("common:pagination.moreThan", { count })
    : String(count);
  const text = (
    <span
      className={cn(
        "shrink-0 text-xs font-medium text-on-secondary",
        !paging && className,
      )}
    >
      {label
        ? `${number} ${label}`
        : capped
          ? number
          : t("common:results", { count })}
    </span>
  );
  if (!paging) return text;
  return (
    <span className={cn("flex shrink-0 items-center gap-3", className)}>
      {text}
      <PaginationArrows {...paging} />
    </span>
  );
}

/** The paging for the bar: none on a window narrower than `xl`. */
function usePagingOnTop(paging: PagingProps | undefined) {
  const wide = useMediaQuery("(min-width: 1280px)");
  return wide ? paging : undefined;
}

/**
 * Leaves the arrows out of a row whose filters they would cut, as a long count
 * or a longer language does. Measured with the arrows drawn and the range at its
 * widest, so the answer depends neither on the last one nor on the page.
 */
function useArrowsRoom(paged: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  // No dependency list: a new count, range or filter is measured again.
  useLayoutEffect(() => {
    const row = ref.current;
    const track = row?.querySelector("[data-filter-track]");
    if (!paged || !row || !track) return;
    const measure = () => {
      row.dataset.arrows = "measured";
      const cut = track.scrollWidth > track.clientWidth + 1;
      row.dataset.arrows = cut ? "hidden" : "shown";
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    for (const chip of track.children) observer.observe(chip);
    return () => observer.disconnect();
  });
  return ref;
}

/**
 * The chips scroll instead of wrapping, so the row is one band whatever the chip
 * count, with the count outside the track.
 */
function SecondaryRow({
  filters,
  filtersLabel,
  count,
  countLabel,
  countCapped,
  paging,
}: {
  filters?: ListControlBarSecondaryFilter[];
  filtersLabel?: string;
  count?: number;
  countLabel?: string;
  countCapped?: boolean;
  paging?: PagingProps;
}) {
  const rowRef = useArrowsRoom(paging !== undefined);
  return (
    // `gap-3` gives the fade room to read as "more to scroll". Below `sm:` the
    // count sits above the chips, which still scroll: wrapped, they pushed the
    // list below the fold.
    <div
      ref={rowRef}
      className={cn(
        "group/filters flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3",
        // The arrows' height, so the list stays put when they come or go.
        paging && filters?.length && "min-h-8",
      )}
    >
      {filters?.length ? (
        <ScrollRow
          data-filter-track
          containerClassName="flex-1"
          className="flex items-center gap-2"
          role={filtersLabel ? "group" : undefined}
          aria-label={filtersLabel}
        >
          {filtersLabel && <RowLabel>{filtersLabel}</RowLabel>}

          {filters.map((f) => (
            <FilterChip key={f.key} filter={f} />
          ))}
        </ScrollRow>
      ) : null}

      {count !== undefined && (
        <ResultCount
          count={count}
          label={countLabel}
          capped={countCapped}
          paging={paging}
          className="order-first sm:order-none sm:ml-auto"
        />
      )}
    </div>
  );
}

export function FilterChip({
  filter,
}: {
  filter: ListControlBarSecondaryFilter;
}) {
  return (
    <button
      type="button"
      data-testid={`filter-${filter.key}`}
      // A toggle: the fill says on or off to the eye, this says it to a
      // screen reader, which otherwise heard the same chip either way.
      aria-pressed={filter.active}
      onClick={filter.onToggle}
      className={cn(
        // A small control on a phone, a compact chip on desktop; `shrink-0` keeps
        // a long label from being squashed.
        "hit-y inline-flex shrink-0 items-center justify-center h-control-sm min-w-touch md:h-7 md:min-w-0 px-3 text-xs",
        "rounded-full transition-colors whitespace-nowrap",
        // No outline: outlined chips above an outlined list are too many borders.
        filter.active
          ? "bg-primary-50 text-on font-medium ring-1 ring-primary-500 md:font-semibold"
          : "bg-surface-raised text-on-secondary hover:text-on",
      )}
    >
      {filter.label}
    </button>
  );
}

/**
 * Filter button and tabs; the tabs scroll, the button stays. Renders nothing when
 * both are absent, so an empty box takes no gap.
 */
function PrimaryTrack({
  filterButton,
  primaryTabs,
}: {
  filterButton?: ListControlBarFilterButtonProps;
  primaryTabs?: ListControlBarPrimaryTabsProps;
}) {
  if (!filterButton && !primaryTabs) return null;
  return (
    <div className="flex items-center gap-2 min-w-0">
      {filterButton && (
        <FilterButton button={filterButton} besideTabs={!!primaryTabs} />
      )}

      {primaryTabs?.label && <RowLabel>{primaryTabs.label}</RowLabel>}

      {primaryTabs && (
        <Tabs
          value={primaryTabs.value}
          onValueChange={primaryTabs.onChange}
          defaultValue={primaryTabs.value}
          panels={false}
          className="min-w-0"
        >
          <TabsList aria-label={primaryTabs.label} wrap={primaryTabs.wrap}>
            {primaryTabs.options.map((opt) => (
              <TabsTrigger
                key={opt.value}
                value={opt.value}
                icon={opt.icon}
                size="sm"
                className="flex-none"
              >
                {opt.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
    </div>
  );
}

export function ListControlBar({
  search,
  primaryTabs,
  secondaryFilters,
  secondaryFiltersLabel,
  viewToggle,
  filterButton,
  resultCount,
  resultCountLabel,
  resultCountCapped,
  paging: pages,
  primaryAction,
  className,
}: ListControlBarProps) {
  const paging = usePagingOnTop(pages);
  const hasRow1 = !!(
    search ||
    primaryTabs ||
    viewToggle ||
    filterButton ||
    primaryAction
  );
  // Without a search field or chips the count moves up to close the first row,
  // instead of sitting alone below.
  const countInRow1 =
    resultCount !== undefined && !search && !secondaryFilters?.length;
  const hasRow2 = !!(
    (secondaryFilters && secondaryFilters.length > 0) ||
    (resultCount !== undefined && !countInRow1)
  );

  if (!hasRow1 && !hasRow2) return null;

  const hasTabsRow = [
    filterButton,
    primaryTabs,
    viewToggle,
    primaryAction,
  ].some(Boolean);

  return (
    <div className={cn("space-y-2 max-md:space-y-2.5", className)}>
      {hasRow1 && (
        // Bottoms, not centres: a control with a visible label above it is
        // taller than the rest, and centred it would push its field down.
        <div className="flex flex-col sm:flex-row sm:field-row gap-2">
          {search && <SearchField search={search} />}

          {/* `min-w-0` without `shrink-0` or `flex-wrap` makes overlong tabs
              scroll; the primary action stays outside the scroller and
              everything else wraps, so nothing is clipped by the root's
              `overflow-x-hidden`. */}
          {/* Only when it has content: an empty sibling still takes the
              search field's gap. */}
          {hasTabsRow && (
            <div className="flex flex-wrap field-row gap-2 min-w-0">
              <PrimaryTrack
                filterButton={filterButton}
                primaryTabs={primaryTabs}
              />

              {/* Outside the scroller, so it wraps instead of being clipped
                  past the edge. */}
              {viewToggle && (
                // Centred on a control's height, wherever the row's bottom is.
                <div className="flex h-control md:h-10 items-center">
                  <ViewToggle toggle={viewToggle} />
                </div>
              )}

              {primaryAction && (
                <div className="flex min-w-0 flex-wrap field-row gap-2">
                  {primaryAction}
                </div>
              )}
            </div>
          )}

          {countInRow1 && (
            <ResultCount
              count={resultCount}
              label={resultCountLabel}
              capped={resultCountCapped}
              paging={paging}
              className="sm:ml-auto sm:self-center"
            />
          )}
        </div>
      )}

      {hasRow2 && (
        <SecondaryRow
          filters={secondaryFilters}
          filtersLabel={secondaryFiltersLabel}
          count={countInRow1 ? undefined : resultCount}
          countLabel={resultCountLabel}
          countCapped={resultCountCapped}
          paging={paging}
        />
      )}
    </div>
  );
}
