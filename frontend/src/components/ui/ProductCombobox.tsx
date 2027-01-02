import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Package, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { cn } from "@/lib/utils";
import { isForbiddenError } from "@/lib/errors";
import { useDebounce } from "@/hooks/useDebounce";
import { useFocusOnMount } from "@/hooks/useFocusOnMount";
import { SEARCH_MAX_LENGTH } from "@/lib/productSearch";
import { placeListPanel, type ListPanelPlace } from "@/lib/listPanelPlacement";
import { readableSku } from "@/lib/readableSku";
import { Button } from "./Button";
import { Input } from "./Input";
import { focusPanelAction } from "./focusPanelAction";

export interface ProductComboboxOption {
  product_template_id: string;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  brand?: string | null;
  image_url?: string | null;
  is_stub?: boolean;
}

type RenderNoResults<T> = (
  query: string,
  select: (product: T) => void,
  /** The panel stands under matches, so it must not say nothing matched. */
  besideMatches?: boolean,
) => React.ReactNode;

/** The endpoint counts a query in code points, so one emoji is one character
 *  to it though `String.length` says two. */
function characterCount(text: string): number {
  return Array.from(text).length;
}

function samePlace(a: DOMRect, b: DOMRect): boolean {
  return a.top === b.top && a.left === b.left;
}

/**
 * A name can be part of another ("Salt" of "Curing salt"), and one past the
 * search limit is searched by its opening only. Matches must not hide "add as
 * new" then: it stays unless a result has that very name.
 */
function createPanelBelow<T extends ProductComboboxOption>({
  query,
  results,
  settled,
  renderNoResults,
  createsFromQuery,
  select,
}: {
  query: string;
  results: T[];
  settled: boolean;
  renderNoResults?: RenderNoResults<T>;
  createsFromQuery?: boolean;
  select: (product: T) => void;
}): React.ReactNode {
  if (!renderNoResults || !settled || results.length === 0) return null;
  if (!createsFromQuery && characterCount(query) <= SEARCH_MAX_LENGTH) {
    return null;
  }
  const wanted = query.toLowerCase();
  if (results.some((r) => r.name.trim().toLowerCase() === wanted)) return null;
  return renderNoResults(query, select, true);
}

/**
 * Whether there is an empty answer to show: a finished search with no match, or
 * text too short to search. The latter can still be created, as a one-character
 * name is valid.
 */
function hasEmptyAnswer({
  searching,
  typed,
  searched,
  settled,
  resultCount,
  canCreate,
}: {
  searching: boolean;
  typed: string;
  searched: string;
  settled: string;
  resultCount: number;
  canCreate: boolean;
}): boolean {
  if (searching) return typed === searched && resultCount === 0;
  return canCreate && typed !== "" && settled === typed;
}

/** Everything an option says about itself before any tie-breaker is added. */
function visibleSignature(product: ProductComboboxOption): string {
  return JSON.stringify([
    product.name,
    readableSku(product.sku),
    product.barcode,
  ]);
}

/** Generated SKUs are hidden, so same-named products get their brand and id tail. */
function twinHint(
  product: ProductComboboxOption,
  results: ProductComboboxOption[],
): string | null {
  const signature = visibleSignature(product);
  const twins = results.filter((r) => visibleSignature(r) === signature);
  if (twins.length < 2) return null;
  const tail = `#${product.product_template_id.slice(-6)}`;
  return product.brand ? `${product.brand} · ${tail}` : tail;
}

interface ProductComboboxProps<T extends ProductComboboxOption> {
  /** Currently picked product, or null while the user searches. */
  value: T | null;
  onSelect: (product: T) => void;
  /** Called when the picked product is cleared. Optional — omit to hide the clear affordance. */
  onClear?: () => void;
  /** Server-side product search, called with the debounced query. */
  search: (query: string) => Promise<T[]>;
  /**
   * Panel content when a finished search matched nothing, the text is too short
   * to search, or it is past the search limit and no result is that name.
   * `select` picks the new record. Without it, an empty search closes.
   */
  renderNoResults?: RenderNoResults<T>;
  /**
   * `renderNoResults` makes a product of the typed text, so it also ends a list
   * of matches none of which has that name.
   */
  createsFromQuery?: boolean;
  /** Extra content at the end of a result row; the caller decides what it marks. */
  renderOptionMeta?: (product: T) => React.ReactNode;
  /** Takes the focus as it mounts: the first field of a sheet. */
  focusOnMount?: boolean;
  /** Visible label, like Input's. */
  label?: string;
  /** Label styling, like Input's — callers with non-standard label rows pass their own. */
  labelClassName?: string;
  placeholder?: string;
  /** Prefix for `data-testid` on the input and the result buttons. */
  testId?: string;
  /** Minimum characters before a search fires (default 2). */
  minQueryLength?: number;
  /** Debounce in ms — one query per this many ms of typing (default 250). */
  debounceMs?: number;
  /**
   * Text the box opens with and searches at once, for a caller that already knows
   * what is wanted (an ingredient's name).
   */
  initialQuery?: string;
  /** Longest text the box takes — a caller that creates from it passes the
   *  name column's limit, so the reader meets it while typing. */
  maxLength?: number;
  /** Marks the field as required (star + announcement) without the browser's own submit blocking. */
  required?: boolean;
  /** The refusal, shown on the field itself. */
  error?: string;
  /** Hears the text in the box, trimmed, for a form that has to say a typed
   *  name is not a pick yet. */
  onQueryChange?: (query: string) => void;
}

/** Searching, failed and empty states; separate to keep the component under the complexity gate. */
function ProductComboboxMessage<T extends ProductComboboxOption>({
  showLoading,
  failed,
  refused,
  onRetry,
  query,
  renderNoResults,
  onSelect,
  t,
}: {
  showLoading: boolean;
  /** The search itself was refused or never ran — not an empty answer. */
  failed: boolean;
  /** ...because the account may not search products: no retry is offered. */
  refused: boolean;
  /** Asks again with the text that failed. */
  onRetry: () => void;
  query: string;
  renderNoResults?: RenderNoResults<T>;
  onSelect: (product: T) => void;
  t: TFunction;
}) {
  if (showLoading) {
    return (
      <div className="flex items-center gap-2 p-3 text-sm text-on-muted">
        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-accent-600" />
        {t("combobox.searching")}
      </div>
    );
  }
  if (failed) {
    // Offering "add as new" here would invite a duplicate of a product the
    // search never got to look for.
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-2 p-3 text-sm text-on-danger"
      >
        <span>{refused ? t("access.denied") : t("combobox.searchFailed")}</span>
        {!refused && (
          <Button type="button" variant="ghost" size="sm" onClick={onRetry}>
            {t("actions.retry")}
          </Button>
        )}
      </div>
    );
  }
  if (renderNoResults) {
    return <>{renderNoResults(query, onSelect)}</>;
  }
  return (
    <div className="p-3 text-sm text-on-muted">
      {t("combobox.noResults", { query })}
    </div>
  );
}

/** One result of the search: image, names, the code it is known by. */
function ProductComboboxRow<T extends ProductComboboxOption>({
  product,
  results,
  id,
  active,
  onPick,
  testId,
  renderOptionMeta,
}: {
  product: T;
  results: T[];
  id: string;
  active: boolean;
  onPick: (product: T) => void;
  testId?: string;
  renderOptionMeta?: (product: T) => React.ReactNode;
}) {
  const rowRef = useRef<HTMLButtonElement>(null);
  // The panel shows a few rows of a longer list, and the focus stays in the box.
  useEffect(() => {
    if (active) rowRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  return (
    <Button
      ref={rowRef}
      size="content"
      id={id}
      role="option"
      aria-selected={active}
      type="button"
      variant="ghost"
      onClick={() => onPick(product)}
      data-testid={testId ? `${testId}-result` : undefined}
      className={cn(
        "w-full justify-start gap-3 px-3 py-2.5 rounded-none text-left border-b border-border last:border-b-0 transition-colors",
        active
          ? "bg-primary-50 dark:bg-primary-900/20 text-primary-900 dark:text-primary-100"
          : "hover:bg-surface-raised text-on",
      )}
    >
      {product.image_url ? (
        <img
          src={product.image_url}
          alt=""
          loading="lazy"
          className="w-8 h-8 rounded-md object-cover shrink-0"
        />
      ) : (
        <div className="w-8 h-8 rounded-md bg-surface-raised flex items-center justify-center shrink-0">
          <Package size={14} className="text-on-muted" />
        </div>
      )}
      <div className="flex-1 min-w-0 text-left">
        <div className="text-sm font-medium text-on truncate">
          {product.name}
        </div>
        {readableSku(product.sku) && (
          <div className="font-mono text-xs text-on-secondary">
            {readableSku(product.sku)}
          </div>
        )}
        {product.barcode && !readableSku(product.sku) && (
          <div className="font-mono text-xs text-on-secondary">
            {product.barcode}
          </div>
        )}
        {twinHint(product, results) && (
          <div className="font-mono text-xs text-on-secondary">
            {twinHint(product, results)}
          </div>
        )}
      </div>
      {renderOptionMeta?.(product) && (
        <div className="shrink-0 self-center">{renderOptionMeta(product)}</div>
      )}
    </Button>
  );
}

/** The results as a listbox, with the caller's "add as new" panel under them
 *  when the text is a name no result carries in full. */
function ProductComboboxList<T extends ProductComboboxOption>({
  id,
  results,
  optionId,
  selectedIndex,
  onPick,
  testId,
  renderOptionMeta,
  footer,
}: {
  /** What the input's `aria-controls` names. */
  id: string;
  results: T[];
  optionId: (index: number) => string;
  selectedIndex: number;
  onPick: (product: T) => void;
  testId?: string;
  renderOptionMeta?: (product: T) => React.ReactNode;
  footer: React.ReactNode;
}) {
  return (
    <>
      <div id={id} role="listbox">
        {results.map((product, idx) => (
          <ProductComboboxRow
            key={product.product_template_id}
            product={product}
            results={results}
            id={optionId(idx)}
            active={selectedIndex === idx}
            onPick={onPick}
            testId={testId}
            renderOptionMeta={renderOptionMeta}
          />
        ))}
      </div>
      {footer && <div className="border-t border-border">{footer}</div>}
    </>
  );
}

/** What Tab can land on inside the panel: the rows have the arrow keys. */
const PANEL_TABBABLE =
  'button:not(:disabled):not([role="option"]), select:not(:disabled), input:not(:disabled), a[href]';

/**
 * A panel left open after focus leaves holds Escape (`hasListboxOpen`), so the
 * sheet around it could not be closed; focus or a press outside the box and panel
 * dismisses it.
 */
function useDismissOnOutside(
  open: boolean,
  inputRef: React.RefObject<HTMLElement | null>,
  panelRef: React.RefObject<HTMLElement | null>,
  setDismissed: (dismissed: boolean) => void,
) {
  useEffect(() => {
    if (!open) return;
    const outside = (target: EventTarget | null) => {
      const node = target as Node | null;
      return (
        !!node &&
        !inputRef.current?.contains(node) &&
        !panelRef.current?.contains(node)
      );
    };
    const onPointerDown = (e: Event) => {
      if (outside(e.target)) setDismissed(true);
    };
    const onFocusIn = (e: FocusEvent) => {
      if (outside(e.target)) setDismissed(true);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [open, inputRef, panelRef, setDismissed]);
}

/**
 * The panel is portalled and fixed against the input's rect: absolute inside a
 * modal it is clipped, cannot flip and inherits the pointer-events freeze.
 */
function usePanelPlacement({
  open,
  inputRef,
  resultCount,
  searching,
  empty,
  footer,
  ownEmptyPanel,
  reset,
}: {
  open: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  resultCount: number;
  /** The panel holds a message (searching, nothing found), not rows. */
  searching: boolean;
  empty: boolean;
  /** An "add as new" panel stands under the rows. */
  footer: boolean;
  /** The caller draws the "nothing found" state, which may hold a form. */
  ownEmptyPanel: boolean;
  reset: () => void;
}): ListPanelPlace | null {
  const loadingOrEmpty = searching || empty;
  const tallEmpty = empty && ownEmptyPanel;
  const resetRef = useRef(reset);
  resetRef.current = reset;
  const [panelPos, setPanelPos] = useState<ListPanelPlace | null>(null);
  // Counts the input's moves that were no scroll, to place the panel again.
  const [inputMoves, setInputMoves] = useState(0);

  useEffect(() => {
    if (!open) {
      setPanelPos(null);
      return;
    }
    const update = () => {
      const rect = inputRef.current?.getBoundingClientRect();
      if (!rect) return;
      const messageOrRows = loadingOrEmpty
        ? 120
        : Math.min(240, Math.max(56, resultCount * 48 + (footer ? 160 : 0)));
      // A form is given the full panel: opened into less room than it needs,
      // its button is out of sight at the window's edge.
      const estimatedHeight = tallEmpty ? 240 : messageOrRows;
      setPanelPos(
        placeListPanel(
          rect,
          estimatedHeight,
          window.innerHeight,
          document.documentElement.clientHeight || window.innerHeight,
        ),
      );
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [
    open,
    inputRef,
    resultCount,
    loadingOrEmpty,
    tallEmpty,
    footer,
    inputMoves,
  ]);

  // Closes the list when the form scrolls, but only if the input really moved and
  // was at rest:
  // - only scrolls of the input's ancestors count, not the list's own or the
  //   input's sideways text scroll;
  // - a scroll event can arrive a frame after the move, for a list opened since;
  // - while a sheet slides in, the browser scrolls with nobody scrolling, so
  //   frames carry the panel along until the input rests.
  useEffect(() => {
    if (!open) return;
    let lastSeen = inputRef.current?.getBoundingClientRect();
    let atRest = false;
    let frame = requestAnimationFrame(function follow() {
      const now = inputRef.current?.getBoundingClientRect();
      if (now && lastSeen) {
        atRest = samePlace(now, lastSeen);
        if (!atRest) setInputMoves((count) => count + 1);
      }
      lastSeen = now;
      frame = requestAnimationFrame(follow);
    });
    const onScroll = (e: Event) => {
      const scrolled = e.target as Node;
      const input = inputRef.current;
      const holdsInput =
        scrolled === document ||
        (scrolled !== input && scrolled.contains(input));
      if (!holdsInput || !atRest || !lastSeen || !input) return;
      if (!samePlace(lastSeen, input.getBoundingClientRect()))
        resetRef.current();
    };
    window.addEventListener("scroll", onScroll, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, inputRef]);
  return panelPos;
}

/**
 * The portalled panel would be skipped by Tab: Tab from the input enters its
 * controls, Shift+Tab off the first returns, Tab off the last returns with it
 * closed so the next Tab leaves the field.
 */
function usePanelTabbing(
  open: boolean,
  inputRef: React.RefObject<HTMLInputElement | null>,
  panelRef: React.RefObject<HTMLElement | null>,
  closeForTab: () => void,
) {
  const closeRef = useRef(closeForTab);
  closeRef.current = closeForTab;
  useEffect(() => {
    if (!open) return;
    // One listener on the document: the panel mounts a render after the open
    // state turns true, so neither element is there to hang a handler on yet.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const input = inputRef.current;
      const panel = panelRef.current;
      const controls = panel
        ? Array.from(panel.querySelectorAll<HTMLElement>(PANEL_TABBABLE))
        : [];
      if (controls.length === 0) return;
      if (e.target === input && !e.shiftKey) {
        e.preventDefault();
        controls[0].focus();
        return;
      }
      const at = controls.indexOf(e.target as HTMLElement);
      if (at < 0) return;
      if (e.shiftKey && at === 0) {
        e.preventDefault();
        input?.focus();
      } else if (!e.shiftKey && at === controls.length - 1) {
        e.preventDefault();
        closeRef.current();
        input?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, inputRef, panelRef]);
}

/** Tells the caller the text each time it changes, however it changed. */
function useReportedQuery(query: string, report?: (query: string) => void) {
  const reportRef = useRef(report);
  reportRef.current = report;
  useEffect(() => reportRef.current?.(query), [query]);
}

/**
 * Shared async product picker: `search` is debounced 250ms and results are
 * portalled so no `overflow` clips them. The caller decides what "search" means
 * and whether a missing product can be created (`renderNoResults`).
 */
export function ProductCombobox<T extends ProductComboboxOption>({
  value,
  onSelect,
  onClear,
  search,
  renderNoResults,
  createsFromQuery,
  renderOptionMeta,
  label,
  labelClassName,
  placeholder,
  testId,
  minQueryLength = 2,
  debounceMs = 250,
  initialQuery,
  maxLength,
  required,
  error,
  onQueryChange,
  focusOnMount,
}: ProductComboboxProps<T>) {
  const { t } = useTranslation("common");
  const inputRef = useRef<HTMLInputElement>(null);
  useFocusOnMount(inputRef, focusOnMount);
  // A changed query must not be answered by the results of the query before
  // it — a slow response arriving late would overwrite a fast newer one.
  const requestSeq = useRef(0);
  // In a ref: callers may inline `search`, and depending on its identity would
  // reset the debounce on every render.
  const searchRef = useRef(search);
  searchRef.current = search;
  const listboxId = useId();
  const optionId = (index: number) => `${listboxId}-option-${index}`;
  // Read in an initializer of its own: a default in the signature counts a
  // branch against this component's complexity limit.
  const [query, setQuery] = useState(() => initialQuery ?? "");
  const [results, setResults] = useState<T[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  // The query the current `results` belong to — without it the "no results"
  // branch would flash while the debounce is still pending.
  const [searchedQuery, setSearchedQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(-1);
  // The search for `searchedQuery` threw: its empty `results` are no answer.
  const [searchFailed, setSearchFailed] = useState(false);
  // ...and it was refused (403), which asking again will not change.
  const [searchRefused, setSearchRefused] = useState(false);
  // Pressing "Try again" asks for the same text once more: the effect below
  // runs on the text alone, which has not changed.
  const [retryCount, setRetryCount] = useState(0);

  const trimmedQuery = query.trim();
  useReportedQuery(trimmedQuery, onQueryChange);
  const settledQuery = useDebounce(trimmedQuery, debounceMs);
  const queryLongEnough = characterCount(trimmedQuery) >= minQueryLength;

  // Emptying the box empties the list at once. Waiting out the debounce
  // first would leave the previous product's results under a blank field.
  useEffect(() => {
    setSelectedIndex(-1);
    if (!queryLongEnough) {
      setResults([]);
      setSearchedQuery("");
      setSearchFailed(false);
      setSearchRefused(false);
      setIsLoading(false);
    }
  }, [trimmedQuery, queryLongEnough]);

  useEffect(() => {
    if (characterCount(settledQuery) < minQueryLength) return;
    const seq = ++requestSeq.current;
    let cancelled = false;
    setIsLoading(true);
    void (async () => {
      try {
        const data = await searchRef.current(settledQuery);
        if (cancelled || seq !== requestSeq.current) return;
        setResults(data);
        setSearchFailed(false);
        setSearchRefused(false);
        setSearchedQuery(settledQuery);
      } catch (error) {
        if (cancelled || seq !== requestSeq.current) return;
        setResults([]);
        setSearchFailed(true);
        setSearchRefused(isForbiddenError(error));
        setSearchedQuery(settledQuery);
      } finally {
        if (!cancelled && seq === requestSeq.current) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [settledQuery, minQueryLength, retryCount]);

  function reset() {
    setQuery("");
    setResults([]);
    setSearchedQuery("");
    setSearchFailed(false);
    setSelectedIndex(-1);
  }

  function select(product: T) {
    onSelect(product);
    reset();
    // The option the pointer or Enter chose unmounts with the panel; the
    // picked field is where the focus stays, not the page body.
    inputRef.current?.focus();
  }

  const searching = queryLongEnough;
  const showLoading = searching && isLoading;
  const showResults = searching && results.length > 0;

  // `query.trim() === searchedQuery` implies the search finished; `showLoading`
  // wins when both are true.
  const showEmpty = hasEmptyAnswer({
    searching,
    typed: trimmedQuery,
    searched: searchedQuery,
    settled: settledQuery,
    resultCount: results.length,
    canCreate: !!renderNoResults,
  });
  // Focus or a press moved outside: the text stays, and typing or returning
  // brings the list back.
  const [dismissed, setDismissed] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  // Set while the focus returns to the input from the panel's last control:
  // the panel stays closed, so the next Tab leaves the field.
  const keepClosed = useRef(false);
  const dropdownOpen = (showResults || showLoading || showEmpty) && !dismissed;
  const closeForTab = () => {
    keepClosed.current = true;
    setDismissed(true);
  };

  useDismissOnOutside(dropdownOpen, inputRef, panelRef, setDismissed);
  usePanelTabbing(dropdownOpen, inputRef, panelRef, closeForTab);
  // Only a finished, successful search for this very text has a say.
  const footer = createPanelBelow({
    query: trimmedQuery,
    results,
    settled: trimmedQuery === searchedQuery && !searchFailed,
    renderNoResults,
    createsFromQuery,
    select,
  });

  const panelPos = usePanelPlacement({
    open: dropdownOpen,
    inputRef,
    resultCount: results.length,
    searching: showLoading,
    empty: showEmpty,
    footer: !!footer,
    ownEmptyPanel: !!renderNoResults,
    reset,
  });

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (
      e.key === "ArrowDown" &&
      selectedIndex >= results.length - 1 &&
      focusPanelAction(panelRef.current)
    ) {
      e.preventDefault();
      setSelectedIndex(-1);
    } else if (e.key === "ArrowDown" && showResults) {
      e.preventDefault();
      setSelectedIndex((prev) => (prev < results.length - 1 ? prev + 1 : prev));
    } else if (e.key === "ArrowUp" && showResults) {
      e.preventDefault();
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : prev));
    } else if (e.key === "Enter" && selectedIndex >= 0 && showResults) {
      e.preventDefault();
      select(results[selectedIndex]);
    } else if (e.key === "Escape") {
      // Escape closes the list and keeps the typed name; the next keystroke
      // reopens it.
      setSelectedIndex(-1);
      setDismissed(true);
    }
  };

  // The way back from the controls under the rows. A unit select keeps its own
  // arrows, so only a button answers Arrow Up.
  const handlePanelKeyDown = (e: React.KeyboardEvent) => {
    const up = e.key === "ArrowUp" && e.target instanceof HTMLButtonElement;
    if (!up && e.key !== "Escape") return;
    e.preventDefault();
    setSelectedIndex(up ? results.length - 1 : -1);
    inputRef.current?.focus();
    // After the focus, which opens the panel.
    if (!up) setDismissed(true);
  };

  return (
    <div className="relative">
      <Input
        ref={inputRef}
        type="text"
        enterKeyHint="search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={dropdownOpen}
        aria-controls={dropdownOpen ? listboxId : undefined}
        aria-activedescendant={
          selectedIndex >= 0 ? optionId(selectedIndex) : undefined
        }
        aria-label={label ? undefined : placeholder}
        label={label}
        labelClassName={labelClassName}
        aria-required={required ? "true" : undefined}
        error={error}
        value={value ? value.name : query}
        onChange={(e) => {
          setQuery(e.target.value);
          setDismissed(false);
        }}
        onFocus={() => {
          if (keepClosed.current) keepClosed.current = false;
          else setDismissed(false);
        }}
        maxLength={maxLength}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        // A picked product is read-only rather than disabled: a disabled
        // field cannot hold the focus the pick leaves in it.
        readOnly={!!value}
        leftIcon={<Search size={16} className="pointer-events-none" />}
        rightIcon={
          isLoading && !value ? (
            <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-accent-600" />
          ) : undefined
        }
        data-testid={testId ? `${testId}-input` : undefined}
      />

      {value && (
        <div className="mt-2 flex items-center gap-2">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            {value.image_url ? (
              <img
                src={value.image_url}
                alt=""
                loading="lazy"
                className="w-8 h-8 shrink-0 rounded-md object-cover"
              />
            ) : (
              <div className="w-8 h-8 shrink-0 rounded-md bg-surface-raised flex items-center justify-center">
                <Package size={14} className="text-on-muted" />
              </div>
            )}
            {/* One long word would push "Clear" out of the form. */}
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <span className="font-medium text-on">{value.name}</span>
              {readableSku(value.sku) && (
                <span className="ml-2 font-mono text-xs text-on-secondary">
                  {readableSku(value.sku)}
                </span>
              )}
            </div>
          </div>
          {onClear && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onClear}
              className="shrink-0"
            >
              {t("actions.clear")}
            </Button>
          )}
        </div>
      )}

      {dropdownOpen &&
        panelPos &&
        createPortal(
          <div
            ref={panelRef}
            // Only hears the keys of the controls it holds.
            role="presentation"
            onKeyDown={handlePanelKeyDown}
            style={{
              position: "fixed",
              top: panelPos.top,
              bottom: panelPos.bottom,
              left: panelPos.left,
              width: panelPos.width,
              maxHeight: panelPos.maxHeight,
              // A modal Radix dialog sets `pointer-events: none` on <body>; this
              // portalled list must re-enable its own or the mouse cannot use it.
              pointerEvents: "auto",
            }}
            // Every state carries this marker so `Sheet` leaves Escape to the
            // picker; the listbox role covers only results.
            data-line-item-dropdown
            className="bg-surface-card border border-border rounded-lg shadow-lg z-[var(--z-modal-nested)] overflow-y-auto overflow-x-hidden ring-1 ring-black/5"
          >
            {showLoading || showEmpty ? (
              <div id={listboxId}>
                <ProductComboboxMessage
                  showLoading={showLoading}
                  failed={searchFailed}
                  refused={searchRefused}
                  onRetry={() => {
                    setRetryCount((n) => n + 1);
                    // The button unmounts with the alert; keep focus in the box.
                    inputRef.current?.focus();
                  }}
                  query={query.trim()}
                  renderNoResults={renderNoResults}
                  onSelect={select}
                  t={t}
                />
              </div>
            ) : (
              <ProductComboboxList
                id={listboxId}
                results={results}
                optionId={optionId}
                selectedIndex={selectedIndex}
                onPick={select}
                testId={testId}
                renderOptionMeta={renderOptionMeta}
                footer={footer}
              />
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
