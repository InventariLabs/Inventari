import { useCallback, useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useTorchAvailable } from "@/module-sdk";
import {
  LineItemsEditor,
  type LineItem,
  type LineItemProduct,
  type LineItemsEditorLabels,
  type RenderUomSelect,
} from "@/modules/shared/components/LineItemsEditor";
import { UomSelect } from "@/modules/shared/components/UomSelect";
import {
  onHandDrawn,
  onHandOf,
  type OnHand,
} from "@/modules/shared/components/OnHandNote";
import { DocumentQuickAddPanel } from "@/modules/warehouse/components/DocumentQuickAddPanel";
import {
  SUMMED_STOCK_MARKER,
  withStockMarkers,
  type LineFieldErrors,
  type QuickAddLineDraft,
  type ReceiptDraftLine,
} from "@/modules/warehouse/components/documentFormShared";
import { useProductSearch } from "@/modules/warehouse/hooks/useProductSearch";
import {
  documentsApi,
  type PriceHint,
} from "@/modules/warehouse/api/documents";
import { formatMoney } from "@/utils/formatters";
import { totalAmounts } from "@/utils/money";

interface DocumentLinesEditorProps {
  lines: ReceiptDraftLine[];
  quickAddOpen: boolean;
  quickAddValue: QuickAddLineDraft;
  /** The quick-add panel creates the product it describes (a receipt). */
  quickAddMakesProduct?: boolean;
  quickAddCreating?: boolean;
  scanOpen: boolean;
  scanLoading: boolean;
  scannerError: string | null;
  isCameraActive: boolean;
  isTorchOn: boolean;
  /** The host listens for a barcode reader: see `LineItemsEditorFeatures`. */
  hardwareScan?: boolean;
  showValueFields?: boolean;
  showTaxField?: boolean;
  /**
   * The rate the server stamps on a line saved without one
   * (`_apply_simple_rate_tax`). The totals must count it, or the form quotes
   * one amount and the document is created for another.
   */
  defaultTaxRate?: string;
  currency?: string | null;
  partnerId?: string | null;
  /**
   * For the price suggestion: a receipt is offered what was last paid, a
   * delivery only the rate of tax.
   */
  documentType: string;
  /**
   * When set, the line search offers the stock in this location and every
   * result carries an item id, which dispatch documents need. A receipt has
   * nothing on the shelf yet, so it searches the catalogue.
   */
  stockLocationId?: string | null;
  /**
   * Name of that location and the way to change it. With both, the search says
   * it is limited to the location and where a product found only elsewhere
   * stands.
   */
  stockLocationName?: string | null;
  onChangeSource?: () => void;
  /** The lines of this document must name a stock record, not a product. */
  needsStockRow?: boolean;
  /**
   * The executor pulls across records (dispatch, scrap), so the search may fold
   * identical records into one row per shelf. A transfer moves a single record
   * and keeps them apart.
   */
  mergeStockRows?: boolean;
  /** A picked record starts at all it holds (a move). */
  wholeRecord?: boolean;
  lineErrors?: LineFieldErrors;
  onAddEmptyLine: () => void;
  onConsolidate?: () => void;
  onQuickAddChange: (updates: Partial<QuickAddLineDraft>) => void;
  onQuickAddSubmit: () => void;
  onQuickAddCancel: () => void;
  onScanToggle: () => void;
  onToggleTorch: () => void;
  onManualCode: (code: string) => void;
  onRemoveLine: (index: number) => void;
  onUpdateLine: (index: number, updates: Partial<ReceiptDraftLine>) => void;
  /** Drawn under each line; return null for a line with nothing to add. */
  renderLineExtra?: (line: ReceiptDraftLine) => ReactNode;
  /**
   * Whether picking a product for this line yielded a price suggestion. Keyed
   * by line, because a miss on one says nothing about the next.
   */
  onPriceHintResult?: (lineKey: string, suggested: boolean) => void;
  /**
   * Set where every line has to name a catalogue product (a receipt): a typed
   * name the search does not find is offered as a new product.
   */
  onCreateProduct?: (lineKey: string, name: string) => void;
  /** The screen listens to a hardware scanner: see LineItemsEditorFeatures. */
  hearsScanner?: boolean;
}

const NULLABLE_FIELDS = [
  "item_id",
  "product_template_id",
  "sku",
  "barcode",
  "brand",
  "image_url",
  "serial_number",
  "onHand",
] as const;

const REQUIRED_STRING_FIELDS = [
  "batch_number",
  "expiry_date",
  "notes",
] as const;

function toReceiptLineUpdates(
  updates: Partial<LineItem>,
): Partial<ReceiptDraftLine> {
  const { key: _ignoredKey, ...rest } = updates;
  const result: Record<string, unknown> = { ...rest };
  for (const field of NULLABLE_FIELDS) {
    if (result[field] === null) {
      result[field] = undefined;
    }
  }
  for (const field of REQUIRED_STRING_FIELDS) {
    if (field in result && result[field] === undefined) {
      result[field] = "";
    }
  }
  return result as Partial<ReceiptDraftLine>;
}

/**
 * Deliveries to a customer: the price hint gives only the rate of tax, since
 * what the goods cost is not what the customer pays. Such a line never looks
 * for a price, so it never reports finding none.
 */
const SALE_TYPES: ReadonlySet<string> = new Set(["OUT", "WZ"]);

/**
 * The price and the tax rate are kept apart. A product nobody has bought has no
 * price, but its rate, the partner's being the most specific, is kept. A price
 * in another currency would be stored under the document's own, so only the
 * rate is taken.
 */
function suggestionFromHint(
  hint: PriceHint,
  documentCurrency?: string | null,
): { suggestion: Partial<ReceiptDraftLine>; priceFitsDocument: boolean } {
  const suggestion: Partial<ReceiptDraftLine> = {};
  const priceFitsDocument =
    hint.unit_price != null &&
    (!hint.currency || !documentCurrency || hint.currency === documentCurrency);
  if (priceFitsDocument) suggestion.unit_price = String(hint.unit_price);
  if (hint.tax_rate != null) suggestion.tax_rate = String(hint.tax_rate);
  return { suggestion, priceFitsDocument };
}

/**
 * Batch, serial and best-before date a picked result writes onto the line. Only
 * a stock-row search owns them (a summed row names none, clearing an earlier
 * value); a catalogue pick names no batch, so the line keeps what was typed or
 * imported.
 */
function pickedLotUpdates(
  product: LineItemProduct,
  named: boolean,
  needsStockRow: boolean,
  stockLocationId: string | null | undefined,
  mergeStockRows: boolean,
): Partial<ReceiptDraftLine> {
  if (!needsStockRow && !stockLocationId && product.item_id == null) return {};
  return batchOfRow(product, named || !mergeStockRows);
}

/** The line's stock figure, plus its quantity for a whole-record pick. */
function stockUpdates(
  onHand: OnHand | undefined,
  wholeRecord: boolean,
): Partial<ReceiptDraftLine> {
  if (wholeRecord && onHand?.quantity) {
    return { onHand, quantity: onHand.quantity };
  }
  return { onHand };
}

function computeLineValue(
  quantity: number,
  price: string,
  currency?: string | null,
  locale?: string,
): string {
  const parsed = parseFloat(price);
  if (!isFinite(parsed) || parsed < 0) return "";
  return formatMoney(quantity * parsed, currency, locale);
}

/**
 * The row a line is filled from, and whether it names its record. A row the
 * person picked does. Enter alone takes the list's first row, unless the typed
 * text is a unit's whole serial number or label code: then it is that unit,
 * wherever the list put it (the search matches a fragment of either).
 */
function rowEntered(
  entered: LineItemProduct,
  chosen: boolean,
  typed: string,
  rows: readonly LineItemProduct[],
): { product: LineItemProduct; named: boolean } {
  const code = typed.trim().toLowerCase();
  const unit =
    chosen || !code
      ? undefined
      : rows.find((row) =>
          [row.serial_number, row.label_code].some(
            (own) => own?.trim().toLowerCase() === code,
          ),
        );
  return { product: unit ?? entered, named: chosen || unit !== undefined };
}

/**
 * The batch a line takes from its stock row. A dispatch takes one only when the
 * person picked the row or typed its serial or label: a product code entered on
 * the first row names just the product, and the draw follows the removal order.
 * A transfer moves the record the row names, so its line always says it.
 */
function batchOfRow(
  product: LineItemProduct,
  named: boolean,
): Pick<ReceiptDraftLine, "batch_number" | "serial_number" | "expiry_date"> {
  if (!named)
    return { batch_number: "", serial_number: undefined, expiry_date: "" };
  return {
    batch_number: product.batch_number ?? "",
    serial_number: product.serial_number ?? undefined,
    expiry_date: product.expiry_date ?? "",
  };
}

export function DocumentLinesEditor({
  lines,
  quickAddOpen,
  quickAddValue,
  quickAddMakesProduct,
  quickAddCreating,
  scanOpen,
  scanLoading,
  scannerError,
  isCameraActive,
  isTorchOn,
  hardwareScan,
  showValueFields = false,
  showTaxField = false,
  defaultTaxRate,
  currency,
  partnerId,
  documentType,
  stockLocationId,
  stockLocationName,
  onChangeSource,
  needsStockRow = false,
  mergeStockRows = false,
  wholeRecord = false,
  lineErrors,
  onAddEmptyLine,
  onConsolidate,
  onQuickAddChange,
  onQuickAddSubmit,
  onQuickAddCancel,
  onScanToggle,
  onToggleTorch,
  onManualCode,
  onRemoveLine,
  onUpdateLine,
  renderLineExtra,
  onPriceHintResult,
  onCreateProduct,
  hearsScanner,
}: DocumentLinesEditorProps) {
  const { t, i18n } = useTranslation(["warehouse", "scan"]);
  const hasTorch = useTorchAvailable();
  const dateLang = i18n.language?.substring(0, 2) ?? "en";
  const {
    results,
    elsewhere,
    reserved,
    isLoading,
    error,
    search,
    clearSearch,
  } = useProductSearch({
    locationId: stockLocationId,
    stockOnly: needsStockRow,
    merge: mergeStockRows,
    partnerId,
  });

  const lineItems = useMemo<LineItem[]>(
    () => lines.map((line) => ({ ...line, key: line._key })),
    [lines],
  );

  const indexByKey = useMemo(() => {
    const map = new Map<string, number>();
    lines.forEach((line, index) => map.set(line._key, index));
    return map;
  }, [lines]);

  const labels: LineItemsEditorLabels = {
    lines: t("fields.lines"),
    addLine: t("lines.addLine"),
    scanOpen: t("scan.open"),
    scanClose: t("scan.close"),
    scanHint: t("scan.hint"),
    scanOpening: t("scan.opening"),
    scanProcessing: t("scan.processing"),
    scanManualLabel: t("scan:manualInputLabel"),
    scanManualPlaceholder: t("scan:manualInputPlaceholder"),
    scanManualSubmit: t("scan:manualInputSubmit"),
    torchOn: t("scan.torchOn"),
    torchOff: t("scan.torchOff"),
    emptyHint: t("picker.addItemsHint"),
    item: t("lines.item"),
    quantity: t("lines.quantity"),
    unitColumn: t("lines.unit"),
    unitPrice: t("lines.unitPrice"),
    lineValue: t("lines.lineValue"),
    taxRate: t("lines.taxRate"),
    taxRatePlaceholder: defaultTaxRate,
    removeLine: t("lines.removeLine"),
    clearProduct: t("common:actions.clear"),
    // With free stock found in other places, "reserved" is said of the source
    // alone.
    noResults: t(
      !reserved
        ? "picker.noResults"
        : elsewhere.length > 0
          ? "picker.allReservedHere"
          : "picker.allReserved",
    ),
    // A screen that moves stock refuses a typed name, so it promises nothing.
    noResultsAdHoc: needsStockRow ? undefined : t("picker.noResultsAdHoc"),
    inStock: t("picker.inStock"),
    addedLabel: t("picker.added"),
    expiryLabel: t("lines.expiryDate"),
    storageLabel: t("register.groupBy_location"),
    adHocBadge: t("lines.adHocBadge"),
    adHocBadgeTooltip: t("lines.adHocBadgeTooltip"),
    subtotal: t("value.totalNet"),
    taxAmount: t("value.totalTax"),
    total: t("value.totalGross"),
    showOptionalFields: t("lines.showOptionalFields"),
    hideOptionalFields: t("lines.hideOptionalFields"),
    consolidate: t("lines.consolidate"),
    batchNumber: t("lines.batchNumber"),
    serialNumber: t("lines.serialNumber"),
    expiryDate: t("lines.expiryDate"),
    expiryFieldHiddenHint: t("lines.expiryFieldHiddenHint"),
    showExpiryField: t("lines.showExpiryField"),
    hideExpiryField: t("lines.hideExpiryField"),
    notes: t("lines.notes"),
  };

  const renderUomSelect: RenderUomSelect = useCallback(
    (value, onChange, convertibleTo) => (
      <UomSelect
        value={value}
        onChange={(_uomId, uom) => onChange(uom.id)}
        convertibleTo={convertibleTo}
        compact
      />
    ),
    [],
  );

  const formatLineValue = useCallback(
    (line: LineItem) =>
      line.unit_price
        ? computeLineValue(
            line.quantity,
            line.unit_price,
            currency,
            i18n.language,
          )
        : "",
    [currency, i18n.language],
  );

  const totals = useMemo(() => {
    // Each line rounded, then summed, the rule of `app/core/money.py`, so this
    // preview agrees with the created document. Rounding only the total differs
    // whenever a line's tax lands on a half.
    const priced = lines.filter((line) => {
      const price = parseFloat(line.unit_price ?? "");
      return isFinite(price) && price >= 0;
    });
    if (priced.length === 0) return undefined;
    const summed = totalAmounts(
      priced.map((line) => ({
        quantity: line.quantity,
        unit_price: line.unit_price,
        // A blank rate is not "no tax": the server applies the profile's.
        tax_rate: line.tax_rate || defaultTaxRate,
      })),
    );
    return {
      subtotal: summed.net.toFixed(2),
      tax: summed.tax.toFixed(2),
      total: summed.gross.toFixed(2),
    };
  }, [lines, defaultTaxRate]);

  const handleUpdateLine = (key: string, updates: Partial<LineItem>) => {
    const index = indexByKey.get(key);
    if (index === undefined) return;
    const next = toReceiptLineUpdates(updates);
    if ("item_id" in updates && updates.item_id === null) {
      // Without a product the line has no stock choice to carry.
      next.meta_data = withStockMarkers(lines[index].meta_data, {});
    }
    onUpdateLine(index, next);
  };

  const handleRemoveLine = (key: string) => {
    const index = indexByKey.get(key);
    if (index === undefined) return;
    onRemoveLine(index);
  };

  const handleSelectProduct = async (
    key: string,
    entered: LineItemProduct,
    chosen: boolean,
  ) => {
    const index = indexByKey.get(key);
    if (index === undefined) return;
    const existing = lines[index];
    const { product, named } = rowEntered(
      entered,
      chosen,
      existing.name,
      results,
    );
    // A move takes the one record; a dispatch or write-off pulls across them.
    const onHand = mergeStockRows
      ? onHandDrawn(product, { named, writeOff: documentType === "SCRAP" })
      : onHandOf(product);
    const alreadyPriced =
      existing.unit_price != null && existing.unit_price !== "";
    onUpdateLine(index, {
      item_id: product.item_id ?? undefined,
      product_template_id: product.product_template_id ?? undefined,
      name: product.name,
      sku: product.sku || undefined,
      barcode: product.barcode || undefined,
      brand: product.brand || undefined,
      image_url: product.image_url || undefined,
      uom_id: product.uom_id || undefined,
      ...stockUpdates(onHand, wholeRecord),
      ...pickedLotUpdates(
        product,
        named,
        needsStockRow,
        stockLocationId,
        mergeStockRows,
      ),
      // A row the person named replaces an earlier scan. A product code entered
      // on a dispatch or write-off names no record, like its barcode scan. A
      // summed row stays within the undated stock it totals, so it is not
      // marked as scanned, which would let the draw reach dated batches.
      meta_data: withStockMarkers(existing.meta_data, {
        scanned_product: !named && mergeStockRows && !product.merged,
        [SUMMED_STOCK_MARKER]: Boolean(product.merged),
      }),
    });

    // Suggest the unit price from the partner pricelist or the latest purchase;
    // never overwrite a price already set.
    const reportPrice = SALE_TYPES.has(documentType)
      ? undefined
      : onPriceHintResult;
    if (!product.product_template_id || !showValueFields) {
      // A hand-named product has no catalogue entry to ask about, and a form
      // that shows no price (a transfer) must not store one the reader never
      // saw. The form counts the line as asked.
      reportPrice?.(key, false);
      return;
    }
    if (alreadyPriced) return;
    try {
      const hint = await documentsApi.priceHint({
        template_id: product.product_template_id,
        document_type: documentType,
        partner_id: partnerId ?? null,
        // The tier the line reaches: a volume price is not the price of five.
        quantity: existing.quantity > 0 ? existing.quantity : null,
      });
      const { suggestion, priceFitsDocument } = suggestionFromHint(
        hint,
        currency,
      );
      if (Object.keys(suggestion).length === 0) {
        reportPrice?.(key, false);
        return;
      }
      reportPrice?.(key, priceFitsDocument);
      onUpdateLine(index, suggestion);
    } catch {
      // Failed, but asked: the form may not keep promising a suggestion.
      reportPrice?.(key, false);
    }
  };

  return (
    <LineItemsEditor
      lines={lineItems}
      mode="document"
      features={{
        scan: true,
        hardwareScan,
        quickAdd: true,
        consolidate: Boolean(onConsolidate),
        optionalFields: true,
        valueFields: showValueFields,
        taxField: showTaxField,
        totals: showValueFields,
        hearsScanner,
      }}
      labels={labels}
      search={{
        results,
        isLoading,
        error,
        scope:
          stockLocationId && stockLocationName && onChangeSource
            ? {
                hint: t("picker.inLocation", { location: stockLocationName }),
                elsewhere,
                elsewhereLabel: (location) =>
                  t("picker.inOtherLocation", { location }),
                changeLabel: t("picker.changeSource"),
                onChange: onChangeSource,
              }
            : undefined,
        createNew: onCreateProduct && {
          label: (name) => t("common:productQuickCreate.addAsNew", { name }),
          onCreate: onCreateProduct,
        },
        onQuery: search,
        onClear: clearSearch,
      }}
      renderUomSelect={renderUomSelect}
      scan={{
        open: scanOpen,
        loading: scanLoading,
        error: scannerError,
        cameraActive: isCameraActive,
        torchOn: isTorchOn,
        torchAvailable: hasTorch,
        onToggle: onScanToggle,
        onToggleTorch,
        onManualCode,
      }}
      quickAddPanel={
        quickAddOpen ? (
          <DocumentQuickAddPanel
            value={quickAddValue}
            onChange={onQuickAddChange}
            onSubmit={onQuickAddSubmit}
            onCancel={onQuickAddCancel}
            makesProduct={quickAddMakesProduct}
            creating={quickAddCreating}
          />
        ) : undefined
      }
      dateLang={dateLang}
      formatLineValue={formatLineValue}
      totals={totals}
      totalsCurrency={currency ?? undefined}
      priceCurrency={currency}
      testIds={{
        shell: "document-lines-table-shell",
        desktopHeader: "document-lines-desktop-header",
        rowLayout: (index) => `document-line-card-layout-${index}`,
        optionalPanel: (index) => `document-line-optional-panel-${index}`,
      }}
      lineErrors={lineErrors}
      // A document line may name the record of an opened package; the server's
      // resolver reads the remainder from the record itself.
      allowOpenRemainder
      oneRecordPerLine={needsStockRow && !mergeStockRows}
      onAddLine={onAddEmptyLine}
      onRemoveLine={handleRemoveLine}
      onUpdateLine={handleUpdateLine}
      onSelectProduct={handleSelectProduct}
      onConsolidate={onConsolidate}
      renderLineExtra={
        renderLineExtra &&
        ((item) => {
          const index = indexByKey.get(item.key);
          return index === undefined ? null : renderLineExtra(lines[index]);
        })
      }
    />
  );
}
