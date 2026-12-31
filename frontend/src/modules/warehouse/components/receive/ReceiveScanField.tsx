import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { focusPanelAction, hasModalLayerOpen } from "@/module-sdk";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useScannerInput } from "@/hooks/useScannerInput";
import { foldHyphens } from "@/module-sdk";
import type { ProductSearchResult } from "@/modules/warehouse/api/documents";
import { useProductSearch } from "@/modules/warehouse/hooks/useProductSearch";
import { createProductTemplate } from "@/lib/api/productTemplateOptions";
import { extractApiError } from "@/lib/errors";
import { placeListPanel, type ListPanelPlace } from "@/module-sdk";
import { ProductQuickCreatePanel } from "@/modules/shared/components/ProductQuickCreateSearch";
import { isNewProductName } from "@/modules/shared/lib/newProductName";
import { cn } from "@/lib/utils";
import { GS1_SEPARATOR, isSeparatorKey } from "@/module-sdk";
import {
  findScannedProduct,
  isCartonGtin,
  PLAIN_BARCODE,
  type ScannedProduct,
} from "./findScannedProduct";
import type { ScannedLot } from "./receiveDraft";

interface Props {
  disabled: boolean;
  /** `oneMore`: a code picked it, so it stands for one more unit. */
  onSelect: (
    product: ProductSearchResult,
    lot?: ScannedLot,
    oneMore?: boolean,
  ) => void;
  /** A carton's code was read and no product carries it. */
  onCarton: (scanned: ScannedProduct) => void;
  /** Takes the focus as it appears: the sheet it stands in was opened to type. */
  focusOnOpen?: boolean;
  /** Also takes what a barcode reader types anywhere on the page. */
  hearsScanner?: boolean;
}

/**
 * The scan/search field at the top of the sheet. A barcode reader types its
 * code and presses Enter; a person types a name and clicks a row or presses
 * Enter for the first. With `hearsScanner`, codes read while the focus is
 * elsewhere are answered the same way, in the order they were read.
 *
 * A supplier's GS1 code is read on Enter: the product is found by its GTIN and
 * brings the code's lot and date with it. A GTIN no product has takes the
 * code's place in the field, so the new product is saved with it. A carton's
 * GTIN is no product's barcode: the field clears and hands the code on, for the
 * person to pick the product.
 *
 * When no match carries the typed name, an account that may write the catalogue
 * is offered to create the product here. Under matches the offer waits for a
 * click or Arrow Down: Enter still takes the first match.
 */
export const ReceiveScanField = forwardRef<HTMLInputElement, Props>(
  function ReceiveScanField(
    { disabled, onSelect, onCarton, focusOnOpen, hearsScanner = false },
    ref,
  ) {
    const { t } = useTranslation("warehouse");
    const canCreate = useCanWrite("items");
    const fieldRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
      if (focusOnOpen) fieldRef.current?.querySelector("input")?.focus();
    }, [focusOnOpen]);
    const [highlighted, setHighlighted] = useState(0);
    const [panelPos, setPanelPos] = useState<ListPanelPlace | null>(null);
    // The code whose GTIN stands in the field while no product has it: its lot
    // and date wait for the product picked or created for it.
    const unknown = useRef<ScannedProduct | null>(null);
    const lotRef = useRef<ScannedLot>();
    const byCode = useRef(false);
    const {
      query,
      setQuery,
      results,
      isLoading,
      error,
      search,
      selectResult,
      clearSearch,
    } = useProductSearch({
      onSelect: (product) => onSelect(product, lotRef.current, byCode.current),
    });

    const typed = query.trim();
    const open = typed.length > 0;
    // An empty list is then the catalogue's answer, not a search still on its
    // way.
    const settledEmpty = !isLoading && !error;
    const offersBesideMatches =
      canCreate &&
      settledEmpty &&
      results.length > 0 &&
      isNewProductName(typed, results);

    // Fixed against the viewport and placed by the field: the lines card's
    // overflow-hidden would cut an absolutely placed panel to a sliver.
    useEffect(() => {
      if (!open) {
        setPanelPos(null);
        return;
      }
      const update = () => {
        const rect = fieldRef.current?.getBoundingClientRect();
        if (!rect) return;
        const estimatedHeight =
          results.length > 0
            ? Math.min(
                240,
                Math.max(56, results.length * 48) +
                  (offersBesideMatches ? 160 : 0),
              )
            : 220;
        const next = placeListPanel(
          rect,
          estimatedHeight,
          window.innerHeight,
          document.documentElement.clientHeight || window.innerHeight,
        );
        setPanelPos((current) =>
          current &&
          current.top === next.top &&
          current.bottom === next.bottom &&
          current.left === next.left &&
          current.width === next.width &&
          current.maxHeight === next.maxHeight
            ? current
            : next,
        );
      };
      update();
      window.addEventListener("resize", update);
      window.addEventListener("scroll", update, true);
      // A sheet sliding in carries the field, so a list placed meanwhile must
      // be placed again once it arrives.
      window.addEventListener("animationend", update, true);
      return () => {
        window.removeEventListener("resize", update);
        window.removeEventListener("scroll", update, true);
        window.removeEventListener("animationend", update, true);
      };
    }, [open, results.length, offersBesideMatches]);

    const choose = (
      product: ProductSearchResult,
      lot = unknown.current?.code === typed ? unknown.current.lot : undefined,
      oneMore = false,
    ) => {
      setHighlighted(0);
      byCode.current = oneMore;
      lotRef.current = lot;
      unknown.current = null;
      selectResult(product);
    };

    // A code read into the field is both the new product's name and its
    // barcode: kept off the product, the next scan of the same code misses.
    const createFromQuery = (name: string, uomId: string) => {
      const code = foldHyphens(name);
      return PLAIN_BARCODE.test(code)
        ? createProductTemplate(code, uomId, { barcode: code })
        : createProductTemplate(name, uomId);
    };

    const chooseFirst = async () => {
      if (!typed) return;
      // The shared hook keeps the previous list while the next query is in
      // flight. Until the answer to what is typed now arrives, Enter does not
      // take from it: a barcode entered over a name search would add the name's
      // first hit.
      if (!isLoading && results.length > 0) {
        const picked = results[Math.min(highlighted, results.length - 1)];
        const code = PLAIN_BARCODE.test(foldHyphens(typed));
        choose(picked, undefined, code);
        return;
      }
      // A scanner's Enter usually arrives before the keystroke search has
      // answered, so ask once, directly, instead of waiting for it.
      const found = await findScannedProduct(typed);
      const isCode =
        found.code !== typed ||
        PLAIN_BARCODE.test(typed) ||
        found.product?.barcode === typed ||
        found.product?.sku === typed;
      // A name that matched nothing stays as typed, for the person to correct.
      if (found.product || found.carton || isCode) answer(found, isCode);
    };

    const answer = (found: ScannedProduct, isCode: boolean) => {
      if (found.product) {
        choose(found.product, found.lot, isCode);
      } else if (found.carton) {
        onCarton(found);
        setQuery("");
        void search("");
      } else {
        // Nobody has this code: it stands in the field with the offer to create
        // the product, selected so that the next code replaces it.
        unknown.current = found;
        flushSync(() => setQuery(found.code));
        void search(found.code);
        const input = fieldRef.current?.querySelector("input");
        input?.focus();
        input?.select();
      }
    };
    const latestAnswer = useRef(answer);
    latestAnswer.current = answer;
    const scans = useRef(Promise.resolve());

    useScannerInput(
      (code) => {
        // A question or a sheet over the page is answered first.
        if (hasModalLayerOpen()) return;
        setHighlighted(0);
        clearSearch();
        scans.current = scans.current.then(async () => {
          try {
            latestAnswer.current(await findScannedProduct(code), true);
          } catch (failure) {
            toast.error(extractApiError(failure, t("scan.error")));
          }
        });
      },
      { enabled: hearsScanner && !disabled },
    );

    // The way back from the controls under the rows. A unit select keeps its own
    // arrows, so only a button answers Arrow Up.
    const handlePanelKeyDown = (event: KeyboardEvent) => {
      const up =
        event.key === "ArrowUp" && event.target instanceof HTMLButtonElement;
      if (!up && event.key !== "Escape") return;
      event.preventDefault();
      fieldRef.current?.querySelector("input")?.focus();
    };

    const createPanel = (
      // Only hears the keys of the controls it holds.
      <div role="presentation" onKeyDown={handlePanelKeyDown}>
        <ProductQuickCreatePanel
          query={typed}
          besideMatches={offersBesideMatches}
          createProduct={createFromQuery}
          onSelect={(product, unit) =>
            choose({
              ...product,
              uom_id: unit.id,
              uom_symbol: unit.symbol,
              is_stub: false,
            })
          }
          testId="receive-scan"
        />
      </div>
    );

    return (
      <div ref={fieldRef} className="min-w-48 flex-1">
        <Input
          ref={ref}
          type="text"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          disabled={disabled}
          value={query}
          leftIcon={<Search size={16} />}
          placeholder={t("receive.scanPlaceholder")}
          aria-label={t("receive.scanLabel")}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={
            results.length > 0 ? "receive-scan-options" : "receive-scan-results"
          }
          onChange={(event) => {
            const value = event.target.value;
            setHighlighted(0);
            setQuery(value);
            // The hook keeps only the answer to the last question, so a slow
            // reply to "ba" cannot replace "bar".
            void search(value);
          }}
          onKeyDown={(event) => {
            // A scanner types a GS1 code's separator as a shortcut, which would
            // otherwise leave nothing in the field.
            if (isSeparatorKey(event.nativeEvent)) {
              event.preventDefault();
              setQuery(query + GS1_SEPARATOR);
              return;
            }
            if (event.key === "ArrowDown") {
              event.preventDefault();
              if (
                offersBesideMatches &&
                highlighted >= results.length - 1 &&
                focusPanelAction(panelRef.current)
              )
                return;
              setHighlighted((current) =>
                Math.min(current + 1, Math.max(results.length - 1, 0)),
              );
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setHighlighted((current) => Math.max(current - 1, 0));
            } else if (event.key === "Escape") {
              setQuery("");
            } else if (event.key === "Enter") {
              event.preventDefault();
              void chooseFirst();
            }
          }}
        />
        {open && panelPos && (
          <div
            ref={panelRef}
            id="receive-scan-results"
            data-line-item-dropdown
            // The offer to create holds a unit select and a button, so the panel
            // is a group of controls, and only the matches in it are a listbox.
            role="group"
            aria-label={t("receive.scanLabel")}
            style={{ position: "fixed", ...panelPos }}
            className="z-[var(--z-popover)] overflow-y-auto rounded-lg border border-border bg-surface-card p-1 shadow-xl"
          >
            {error ? (
              <p role="alert" className="px-2 py-1.5 text-sm text-on-danger">
                {error}
              </p>
            ) : results.length > 0 ? (
              <>
                <div
                  id="receive-scan-options"
                  role="listbox"
                  aria-label={t("receive.scanLabel")}
                >
                  {results.map((product, index) => (
                    <Button
                      key={`${product.product_template_id ?? "item"}-${product.item_id ?? index}`}
                      type="button"
                      variant="ghost"
                      size="row"
                      role="option"
                      aria-selected={index === highlighted}
                      className={cn(
                        "w-full flex-col items-start justify-start gap-0 rounded-md px-2 py-1.5 text-left",
                        index === highlighted
                          ? "bg-surface-raised"
                          : "hover:bg-surface-raised",
                      )}
                      onMouseEnter={() => setHighlighted(index)}
                      onClick={() => choose(product)}
                    >
                      <span className="text-sm text-on">{product.name}</span>
                      {(product.sku || product.barcode) && (
                        <span className="text-xs text-on-secondary">
                          {product.sku || product.barcode}
                        </span>
                      )}
                    </Button>
                  ))}
                </div>
                {offersBesideMatches && (
                  <div className="border-t border-border">{createPanel}</div>
                )}
              </>
            ) : isLoading ? (
              <p className="px-2 py-1.5 text-sm text-on-secondary">
                {t("receive.scanSearching")}
              </p>
            ) : canCreate && settledEmpty && !isCartonGtin(typed) ? (
              createPanel
            ) : (
              <p className="px-2 py-1.5 text-sm text-on-secondary">
                {isCartonGtin(typed)
                  ? t("receive.cartonCode", { code: typed })
                  : t("receive.noProductFound", { code: typed })}
              </p>
            )}
          </div>
        )}
      </div>
    );
  },
);
