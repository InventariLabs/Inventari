import { useState, useEffect, useCallback, useRef } from "react";
import { useDebounce } from "@/hooks/useDebounce";
import { useQueuedSearchParams } from "@/hooks/useQueuedSearchParams";

/**
 * Whether a list shows its narrowing tools: once it has rows, or while the reader
 * has narrowed it and needs a way back. An empty, unnarrowed list offers none.
 */
export function showListControls(state: {
  isLoading: boolean;
  total: number;
  isNarrowed: boolean;
}): boolean {
  return state.isLoading || state.total > 0 || state.isNarrowed;
}

type FilterValue = string | boolean | number;

/** One filter managed by useFilteredList. */
interface FilterConfig<V> {
  /** Value when the address names none; it stays out of the address. */
  default: V;
  /** URL search-param key; the filter's own name when omitted. */
  urlKey?: string;
  /**
   * For boolean filters sharing a `urlKey`: the param value that turns this one
   * on (without it, any non-empty value does). Several can be on, stored
   * comma-separated: `?filter=expired,low-stock`.
   */
  urlValue?: string;
  /**
   * False for a choice that orders or picks a view without removing rows: not
   * part of `isNarrowed`, and `clearFilters` keeps it.
   */
  narrows?: boolean;
}

/** Each key is a filter. */
type FilterDefinitions = Record<string, FilterConfig<FilterValue>>;

/** The page number, 1-based; absent on the first page. */
const PAGE_KEY = "page";
/** Rows per page, when the reader picked other than the list's own. */
const LIMIT_KEY = "per_page";
/** The cursors of a keyset-paged list, one per page walked, oldest first. */
const CURSOR_KEY = "cursor";
/**
 * How many previous keyset cursors are kept; each is ~150 characters and a server
 * may refuse an overlong address. Beyond it, "previous" goes to page one.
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
 * The search text, kept in the address. It is its own state because the router
 * commits in a transition, which would drop keystrokes; an outside address change
 * (link, Back) still wins over the echoes of its own writes.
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
 * A list screen's search, filters and page, kept in the address so Back, reload
 * and shared links restore them. Changing search, a filter or page size returns
 * to page one. Numbered lists read `skip`/`limit`; keyset ones read `cursor`
 * and use `goNext`/`goPrev`.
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

  /** Update one filter by key. */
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
   * Whether search or a narrowing filter is active, so an empty list can say "not
   * found" rather than "nothing yet".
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
     * Writes the screen's own address state (e.g. an open dialog) through the
     * filters' queue; a direct write would drop a filter written at the same
     * moment. Replaces the history entry; `{ push: true }` adds one, so Back
     * closes it.
     */
    writeParams,
  };
}
