import { useState, useEffect, useCallback, useRef } from "react";
import { useDebounce } from "@/hooks/useDebounce";
import { useQueuedSearchParams } from "@/hooks/useQueuedSearchParams";

/**
 * Whether a list screen should render its narrowing tools.
 *
 * An empty list means two different things — "there is nothing here yet" and
 * "your filter found nothing" — and a screen that cannot tell them apart
 * offers eight ways to sort nothing. The tools come back with the first row,
 * and whenever the reader has narrowed the list themselves and needs a way to
 * widen it again.
 *
 * Pages using `useFilteredList` pass its `isNarrowed`; pages holding their own
 * filter state compute the same question locally. Either way the rule itself
 * lives here once.
 */
export function showListControls(state: {
  isLoading: boolean;
  total: number;
  isNarrowed: boolean;
}): boolean {
  return state.isLoading || state.total > 0 || state.isNarrowed;
}

type FilterValue = string | boolean | number;

/**
 * Configuration for a single filter managed by useFilteredList.
 */
interface FilterConfig<V> {
  /** Value when the address names none; it stays out of the address. */
  default: V;
  /** URL search-param key; the filter's own name when omitted. */
  urlKey?: string;
  /**
   * For boolean filters that share a `urlKey` (e.g. `?filter=expiring` vs
   * `?filter=expired`), set this to the param value that should flip the
   * boolean to `true`.  When omitted and the default is boolean, any
   * non-empty param value sets the boolean to `true`.  Several such filters
   * can be on at once: the param then carries their values comma-separated
   * (`?filter=expired,low-stock`), so each filter keeps its own place in it.
   */
  urlValue?: string;
  /**
   * False for a choice that orders the list or picks its view without taking
   * rows away: it does not make `isNarrowed`, and `clearFilters` keeps it.
   */
  narrows?: boolean;
}

/**
 * Configuration object for useFilteredList.
 * Each key becomes a filter; the value is its config.
 */
type FilterDefinitions = Record<string, FilterConfig<FilterValue>>;

/** The page number, 1-based; absent on the first page. */
const PAGE_KEY = "page";
/** Rows per page, when the reader picked other than the list's own. */
const LIMIT_KEY = "per_page";
/** The cursors of a keyset-paged list, one per page walked, oldest first. */
const CURSOR_KEY = "cursor";
/**
 * How many pages back a keyset list remembers. Each cursor is some 150
 * characters, and an address a server refuses on reload is worse than a
 * "previous" that returns to the first page after this many.
 */
const CURSORS_KEPT = 20;

/** Read one filter's value out of the URL, or its default when absent. */
function valueFromParam(
  cfg: FilterConfig<FilterValue>,
  param: string | null,
): FilterValue {
  if (param === null) return cfg.default;
  if (typeof cfg.default === "boolean") {
    return cfg.urlValue
      ? param.split(",").includes(cfg.urlValue)
      : param.length > 0;
  }
  if (typeof cfg.default === "number") {
    const n = Number(param);
    return isNaN(n) ? cfg.default : n;
  }
  return param;
}

function writeValue(
  next: URLSearchParams,
  urlKey: string,
  cfg: FilterConfig<FilterValue>,
  value: FilterValue,
) {
  if (cfg.urlValue && typeof value === "boolean") {
    // Filters sharing this param each own one value in its list.
    const held = (next.get(urlKey) ?? "").split(",").filter(Boolean);
    const rest = held.filter((v) => v !== cfg.urlValue);
    const updated = value ? [...rest, cfg.urlValue] : rest;
    if (updated.length > 0) next.set(urlKey, updated.join(","));
    else next.delete(urlKey);
  } else if (value === cfg.default) {
    next.delete(urlKey);
  } else {
    next.set(urlKey, String(value));
  }
}

/** A whole number above zero from the address, or the fallback. */
function positive(param: string | null, fallback: number): number {
  const n = Number(param);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** Zero-based index of the page the address names. */
function pageIndex(params: URLSearchParams): number {
  return positive(params.get(PAGE_KEY), 1) - 1;
}

function writePage(next: URLSearchParams, index: number) {
  if (index > 0) next.set(PAGE_KEY, String(index + 1));
  else next.delete(PAGE_KEY);
}

/** A new question starts its answer from the first page. */
function dropPosition(next: URLSearchParams) {
  next.delete(PAGE_KEY);
  next.delete(CURSOR_KEY);
}

/**
 * The search field's own text, kept in the address.
 *
 * The field is state of its own, because the router commits an address in a
 * transition and a field fed from it would drop keystrokes. The address is
 * still the authority when somebody else changes it (a link, Back): the field
 * follows, and the echoes of its own writes are told apart from that.
 */
function useSearchField(
  urlKey: string,
  searchParams: URLSearchParams,
  writeParams: (edit: (next: URLSearchParams) => void) => void,
) {
  const inAddress = searchParams.get(urlKey) ?? "";
  const [value, setValue] = useState(inAddress);
  const written = useRef<string[]>([]);
  const seen = useRef(inAddress);

  useEffect(() => {
    if (inAddress === seen.current) return;
    seen.current = inAddress;
    const echo = written.current.indexOf(inAddress);
    if (echo >= 0) {
      written.current.splice(0, echo + 1);
      return;
    }
    written.current = [];
    setValue(inAddress);
  }, [inAddress]);

  const set = useCallback(
    (next: string) => {
      setValue(next);
      written.current.push(next);
      writeParams((params) => {
        if (next) params.set(urlKey, next);
        else params.delete(urlKey);
        dropPosition(params);
      });
    },
    [urlKey, writeParams],
  );

  return [value, set] as const;
}

/**
 * The state of a list screen: its search, its filters and the page it is on,
 * all kept in the address. A screen opened from the list and left with Back,
 * a reload and a shared link find the list as the reader left it.
 *
 * Changing the search, a filter or the page size returns to the first page.
 * A list paged by number reads `skip`/`limit`; one paged by the last row seen
 * reads `cursor` and walks with `goNext`/`goPrev`.
 *
 * @example
 * const f = useFilteredList({
 *   location: { default: "" },
 *   expiring: { default: false, urlKey: "filter", urlValue: "expiring" },
 * }, { searchDebounceMs: 400, limit: 100 });
 *
 * // f.values.location, f.setFilter("location", "abc"), f.search, f.skip …
 */
export function useFilteredList<T extends FilterDefinitions>(
  filterDefs: T,
  options?: {
    searchDebounceMs?: number;
    limit?: number;
    /** The URL param holding the typed search. */
    urlSearchKey?: string;
  },
) {
  const {
    searchDebounceMs = 400,
    limit: defaultLimit = 100,
    urlSearchKey = "search",
  } = options ?? {};
  const [searchParams, writeParams] = useQueuedSearchParams();

  const [searchInput, setSearchInput] = useSearchField(
    urlSearchKey,
    searchParams,
    writeParams,
  );
  const search = useDebounce(searchInput, searchDebounceMs);

  const entries = Object.entries(filterDefs);
  const values = Object.fromEntries(
    entries.map(([key, cfg]) => [
      key,
      valueFromParam(cfg, searchParams.get(cfg.urlKey ?? key)),
    ]),
  );

  /**
   * Update a single filter value by key.
   */
  const setFilter = (key: string, value: FilterValue) => {
    const cfg = filterDefs[key];
    writeParams((next) => {
      writeValue(next, cfg.urlKey ?? key, cfg, value);
      dropPosition(next);
    });
  };

  /** The search and every filter that narrows, back as they were found. */
  const clearFilters = () => {
    setSearchInput("");
    writeParams((next) => {
      for (const [key, cfg] of entries) {
        if (cfg.narrows !== false) next.delete(cfg.urlKey ?? key);
      }
    });
  };

  // ── Pagination ──
  const limit = positive(searchParams.get(LIMIT_KEY), defaultLimit);
  const page = pageIndex(searchParams);
  const skip = page * limit;

  const setSkip = useCallback(
    (next: number) =>
      writeParams((params) => {
        const size = positive(params.get(LIMIT_KEY), defaultLimit);
        writePage(params, Math.floor(Math.max(next, 0) / size));
      }),
    [defaultLimit, writeParams],
  );
  const setLimit = (next: number) =>
    writeParams((params) => {
      if (next === defaultLimit) params.delete(LIMIT_KEY);
      else params.set(LIMIT_KEY, String(next));
      dropPosition(params);
    });
  const onPrev = () =>
    writeParams((params) =>
      writePage(params, Math.max(pageIndex(params) - 1, 0)),
    );
  const onNext = () =>
    writeParams((params) => writePage(params, pageIndex(params) + 1));
  const resetPagination = () => writeParams(dropPosition);

  // ── Keyset pagination ──
  const cursor = searchParams.getAll(CURSOR_KEY).at(-1);
  const goNext = useCallback(
    (nextCursor: string | null | undefined) => {
      if (!nextCursor) return;
      writeParams((params) => {
        const walked = params.getAll(CURSOR_KEY);
        if (walked.at(-1) === nextCursor) return;
        params.delete(CURSOR_KEY);
        for (const c of [...walked, nextCursor].slice(-CURSORS_KEPT))
          params.append(CURSOR_KEY, c);
        writePage(params, pageIndex(params) + 1);
      });
    },
    [writeParams],
  );
  const goPrev = useCallback(
    () =>
      writeParams((params) => {
        const back = params.getAll(CURSOR_KEY).slice(0, -1);
        params.delete(CURSOR_KEY);
        // Past the oldest cursor kept, the way back is the first page.
        if (back.length === 0) {
          params.delete(PAGE_KEY);
          return;
        }
        for (const c of back) params.append(CURSOR_KEY, c);
        writePage(params, pageIndex(params) - 1);
      }),
    [writeParams],
  );

  /**
   * Whether the reader has narrowed the list.
   *
   * An empty list means two different things — "there is nothing here yet"
   * and "your filter found nothing" — and a screen that cannot tell them
   * apart offers narrowing tools over zero rows and calls the result "not
   * found".
   */
  const isNarrowed =
    search.trim().length > 0 ||
    entries.some(
      ([key, cfg]) => cfg.narrows !== false && values[key] !== cfg.default,
    );

  return {
    isNarrowed,
    search,
    searchInput,
    setSearchInput,
    skip,
    setSkip,
    limit,
    setLimit,
    onPrev,
    onNext,
    resetPagination,
    /** Zero-based index of the page on screen. */
    page,
    /** The cursor to ask for this page with; none for the first. */
    cursor,
    goNext,
    goPrev,
    /** Current values for all defined filters. */
    values: values as {
      [K in keyof T]: T[K]["default"];
    },
    /** Update a single filter value. */
    setFilter,
    clearFilters,
    /**
     * Edit the address through the same queue the filters write through, for
     * a control of the screen's own that keeps its state in the address too
     * — an open dialog, say. A write past it starts from the address on screen
     * and drops a filter written in the same moment. The write replaces the
     * entry on screen; `{ push: true }` adds one, for a state Back should
     * leave (a dialog).
     */
    writeParams,
  };
}
