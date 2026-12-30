import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { Package, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import LoadingSpinner from "@/components/LoadingSpinner";
import { placeListPanel, type ListPanelPlace } from "@/module-sdk";
import { Button } from "@/components/ui/Button";
import { InlineQueryError } from "@/components/ui/QueryResult";
import type { LineItemProduct, LineItemSearchScope } from "./types";
import { formatDate, formatQuantityValue } from "@/utils/formatters";
import { unitLabel } from "@/lib/i18nHelpers";
import { readableSku } from "@/lib/readableSku";

interface LineItemSearchDropdownProps {
  results: LineItemProduct[];
  isLoading: boolean;
  /** Why the search could not be answered: said instead of "no results". */
  error?: string | null;
  onRetry?: () => void;
  selectedIndex: number;
  lineName: string;
  noResultsLabel: string;
  /** Under the no-results line: what happens to the typed name anyway. */
  adHocLabel?: string;
  /** Label prefixing a stock hit's quantity; omitted for catalogue searches. */
  inStockLabel?: string;
  expiryLabel?: string;
  /** Label prefixing the shelf a stock hit stands on. */
  storageLabel?: string;
  /** Label prefixing a stock hit's landing date. */
  addedLabel?: string;
  /** Set when the search is limited to one place. */
  scope?: LineItemSearchScope;
  /** The offer to make the typed name a product, when nothing matched it. */
  createLabel?: string;
  onCreate?: () => void;
  /** The same offer also ends the matches, as the option after the last. */
  offersBesideMatches?: boolean;
  onSelect: (product: LineItemProduct) => void;
  /**
   * DOM id of the input this dropdown anchors to. When given, the list renders
   * in a portal positioned against the input, because a modal's scrolling form
   * would clip an inline `absolute` list. Without it the list is inline.
   */
  anchorId?: string;
  /**
   * Called when a scroll moves the input while the portal list is open: the
   * parent should close it, because the fixed list cannot follow.
   */
  onRequestClose?: () => void;
  /** DOM id for the list, so the input can point at it with aria-controls. */
  listboxId?: string;
  /** Builds the id of the option at `index`, for aria-activedescendant. */
  optionId?: (index: number) => string;
}

/** Everything a row says besides its record code. */
function visibleSignature(product: LineItemProduct): string {
  return JSON.stringify([
    product.name,
    readableSku(product.sku),
    product.barcode,
    product.serial_number,
    product.added_date ? formatDate(product.added_date) : null,
    product.expiry_date,
    product.location_name,
    product.available_quantity,
    product.uom_symbol,
  ]);
}

/**
 * Brand and id tail for a row that reads like a sibling. A stock hit gives its
 * record id. A catalogue hit gives its template's, and so does a merged row,
 * which is a shelf total and not the record its `item_id` names.
 */
function twinHint(product: LineItemProduct): string | null {
  const id = product.merged
    ? product.product_template_id
    : (product.item_id ?? product.product_template_id);
  if (!id) return null;
  const tail = `#${id.slice(-6)}`;
  return product.brand ? `${product.brand} · ${tail}` : tail;
}

interface CreateOfferProps {
  /** Without a label or a handler there is no offer. */
  label?: string;
  onCreate?: () => void;
  onRequestClose?: () => void;
  /** Set when the offer ends a list of matches, as its last option. */
  option?: { id?: string; highlighted: boolean };
}

/** The same offer `ProductQuickCreateSearch` makes elsewhere. */
function CreateOffer({
  label,
  onCreate,
  onRequestClose,
  option,
}: CreateOfferProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const highlighted = option?.highlighted ?? false;

  // The offer ends a list that may be taller than the panel.
  useEffect(() => {
    if (highlighted) buttonRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [highlighted]);

  if (!onCreate || !label) return null;
  return (
    <div role="presentation" className="border-t border-border p-2">
      <Button
        ref={buttonRef}
        size="content"
        type="button"
        variant="ghost"
        {...(option && {
          id: option.id,
          role: "option",
          "aria-selected": highlighted,
        })}
        // Keeps the focus: a press outlasting the grace window after a blur must land.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          onCreate();
          onRequestClose?.();
        }}
        leftIcon={<Plus size={16} className="shrink-0" />}
        className="min-h-control w-full justify-start rounded-lg border border-dashed border-accent/40 bg-accent/10 px-3 py-2.5 text-left text-sm text-accent-700 hover:bg-accent/20 aria-selected:border-solid aria-selected:border-accent aria-selected:bg-accent/20 md:min-h-10 dark:text-accent-300"
        data-testid="line-item-create-product"
      >
        <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
          {label}
        </span>
      </Button>
    </div>
  );
}

export function LineItemSearchDropdown({
  results,
  isLoading,
  error,
  onRetry,
  selectedIndex,
  lineName,
  noResultsLabel,
  adHocLabel,
  inStockLabel,
  expiryLabel,
  storageLabel,
  addedLabel,
  scope,
  createLabel,
  onCreate,
  offersBesideMatches,
  onSelect,
  anchorId,
  onRequestClose,
  listboxId,
  optionId,
}: LineItemSearchDropdownProps) {
  const { t } = useTranslation("common");
  const dropdownRef = useRef<HTMLDivElement>(null);
  // Where the input stood when the panel was last placed against it.
  const placedAt = useRef<{ top: number; left: number } | null>(null);
  const [pos, setPos] = useState<ListPanelPlace | null>(null);

  const hasList = results.length > 0;
  const hasNoResults =
    results.length === 0 && lineName.length >= 2 && !isLoading;
  const showDropdown = hasList || hasNoResults;
  const elsewhere = hasNoResults ? (scope?.elsewhere ?? []) : [];
  const anchor = anchorId ? document.getElementById(anchorId) : null;

  useLayoutEffect(() => {
    if (!showDropdown || !anchor) {
      setPos(null);
      return;
    }
    const update = () => {
      const rect = anchor.getBoundingClientRect();
      placedAt.current = { top: rect.top, left: rect.left };
      const itemCount =
        Math.max(results.length, 1) + (offersBesideMatches ? 1 : 0);
      const estimatedHeight = Math.min(240, Math.max(48, itemCount * 44));
      // An on-screen keyboard shrinks the visual viewport and leaves the window
      // as it was.
      const visibleHeight = window.visualViewport?.height ?? window.innerHeight;
      setPos(
        placeListPanel(
          rect,
          estimatedHeight,
          visibleHeight,
          document.documentElement.clientHeight || window.innerHeight,
        ),
      );
    };
    update();
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    return () => {
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
    };
  }, [showDropdown, results.length, offersBesideMatches, anchor]);

  // A fixed list must not stay behind when a scroll carries its input away. It
  // closes only if the scrolled element holds the input and the input really
  // moved from where the panel was placed: a scroll event can also arrive for a
  // layout move from before the list opened, or for a container that did not
  // shift the input.
  useEffect(() => {
    if (!showDropdown || !anchor) return;
    const onScroll = (e: Event) => {
      const scrolled = e.target as Node;
      if (scrolled === anchor || !scrolled.contains(anchor)) return;
      const placed = placedAt.current;
      const rect = anchor.getBoundingClientRect();
      if (placed && placed.top === rect.top && placed.left === rect.left) {
        return;
      }
      onRequestClose?.();
    };
    window.addEventListener("scroll", onScroll, true);
    return () => window.removeEventListener("scroll", onScroll, true);
  }, [showDropdown, anchor, onRequestClose]);

  if (results.length === 0 && isLoading) {
    return (
      <div className="absolute right-3 top-1/2 -translate-y-1/2">
        <LoadingSpinner />
      </div>
    );
  }

  // The panel exists only for results or a finished search that found none.
  // Focusing an untouched field must not open it: "no results" would be untrue,
  // and the sheet's Escape handling watches for every open panel.
  if (!showDropdown) return null;

  // The record code is only for rows that would otherwise read the same.
  const signatureCounts = new Map<string, number>();
  for (const product of results) {
    const signature = visibleSignature(product);
    signatureCounts.set(signature, (signatureCounts.get(signature) ?? 0) + 1);
  }

  const scopeHint = scope && (
    <p className="px-3 pt-2 text-xs text-on-muted">{scope.hint}</p>
  );

  const offer = { label: createLabel, onCreate, onRequestClose };

  const listContent = hasList ? (
    <>
      {results.map((product, idx) => (
        <Button
          size="content"
          // Two stock records can share a template or have none, so the record's
          // own id tells rows apart. The catalogue search has only the template's
          // id.
          key={product.item_id ?? product.product_template_id ?? `row-${idx}`}
          id={optionId?.(idx)}
          role="option"
          aria-selected={selectedIndex === idx}
          type="button"
          variant="ghost"
          className={cn(
            "w-full justify-start gap-3 px-3 py-2 text-left transition-colors",
            selectedIndex === idx
              ? "bg-primary-50 dark:bg-primary-900/20 text-primary-900 dark:text-primary-100"
              : "hover:bg-surface-raised text-on",
          )}
          onClick={() => onSelect(product)}
        >
          {product.image_url ? (
            <img
              src={product.image_url}
              alt=""
              loading="lazy"
              className="w-8 h-8 rounded object-cover"
            />
          ) : (
            <div className="w-8 h-8 rounded bg-surface-raised flex items-center justify-center shrink-0">
              <Package size={14} className="text-on-muted" />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="text-sm font-medium truncate">{product.name}</div>
            <div className="flex flex-wrap gap-2 text-xs text-on-secondary">
              {readableSku(product.sku) && (
                <span className="font-mono">{readableSku(product.sku)}</span>
              )}
              {product.barcode && (
                <span className="font-mono">{product.barcode}</span>
              )}
              {product.serial_number && (
                <span className="font-mono">{product.serial_number}</span>
              )}
              {/* Rows that match on everything else printed (records made the
                same day, catalogue products sharing a name) are told apart by
                brand and id tail. */}
              {(signatureCounts.get(visibleSignature(product)) ?? 0) > 1 &&
                twinHint(product) && (
                  <span className="font-mono">{twinHint(product)}</span>
                )}
              {product.added_date && (
                <span>
                  {addedLabel ? `${addedLabel}: ` : ""}
                  {formatDate(product.added_date)}
                </span>
              )}
              {product.expiry_date && (
                <span>
                  {expiryLabel ? `${expiryLabel}: ` : ""}
                  {product.expiry_date}
                </span>
              )}
              {/* A zone's search covers the shelves below it, so the shelf tells
                same-named rows apart and says where to walk. */}
              {product.location_name && (
                <span>
                  {storageLabel ? `${storageLabel}: ` : ""}
                  {product.location_name}
                </span>
              )}
              {product.available_quantity != null && (
                <span>
                  {inStockLabel ? `${inStockLabel}: ` : ""}
                  {formatQuantityValue(product.available_quantity)}
                  {product.uom_symbol
                    ? ` ${unitLabel(t, product.uom_symbol)}`
                    : ""}
                </span>
              )}
            </div>
          </div>
        </Button>
      ))}
      {offersBesideMatches && (
        <CreateOffer
          {...offer}
          option={{
            id: optionId?.(results.length),
            highlighted: selectedIndex === results.length,
          }}
        />
      )}
    </>
  ) : error ? (
    // Pressing Retry must not blur the input: the panel closes with the focus.
    <div role="presentation" onMouseDown={(e) => e.preventDefault()}>
      <InlineQueryError
        error={error}
        message={error}
        onRetry={onRetry}
        className="px-3 py-2"
      />
    </div>
  ) : (
    <>
      <p className="text-xs text-on-muted text-center py-2">
        {noResultsLabel}
        {adHocLabel && (
          <span className="block pt-0.5" data-testid="line-item-adhoc-hint">
            {adHocLabel}
          </span>
        )}
      </p>
      <CreateOffer {...offer} />
      {scope && elsewhere.length > 0 && (
        <div className="border-t border-border px-3 py-2">
          {/* Information, not options: a line for a product the source location
              does not hold could not be carried out. */}
          <ul className="space-y-1 text-sm text-on">
            {elsewhere.map((product, idx) => (
              <li
                key={product.item_id ?? product.product_template_id ?? idx}
                className="truncate"
              >
                <span className="font-medium">{product.name}</span>
                {product.location_name && (
                  <span className="text-on-secondary">
                    {" — "}
                    <span>{scope.elsewhereLabel(product.location_name)}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
          <Button
            type="button"
            variant="link"
            size="sm"
            className="mt-1"
            onClick={() => {
              scope.onChange();
              onRequestClose?.();
            }}
          >
            {scope.changeLabel}
          </Button>
        </div>
      )}
    </>
  );

  if (anchor && pos) {
    return createPortal(
      <div
        ref={dropdownRef}
        data-line-item-dropdown
        style={{
          position: "fixed",
          top: pos.top,
          bottom: pos.bottom,
          left: pos.left,
          width: pos.width,
          maxHeight: pos.maxHeight,
        }}
        id={listboxId}
        role={hasList ? "listbox" : undefined}
        className="bg-surface-card border border-border rounded-lg shadow-xl z-[var(--z-modal-nested)] overflow-y-auto overflow-x-hidden ring-1 ring-black/5"
      >
        {scopeHint}
        {listContent}
      </div>,
      document.body,
    );
  }

  return (
    <div
      data-line-item-dropdown
      id={listboxId}
      role={hasList ? "listbox" : undefined}
      className="absolute top-full left-0 z-[var(--z-modal)] mt-1 w-full bg-surface-card border border-border rounded-lg shadow-xl max-h-60 overflow-y-auto overflow-x-hidden ring-1 ring-black/5"
    >
      {scopeHint}
      {listContent}
    </div>
  );
}
