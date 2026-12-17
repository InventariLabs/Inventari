import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useTorchAvailable } from "@/module-sdk";
import {
  LineItemsEditor,
  type LineItem,
  type LineItemErrors,
  type LineItemProduct,
  type LineItemsEditorLabels,
  type RenderUomSelect,
} from "@/modules/shared/components/LineItemsEditor";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { UomSelect } from "@/modules/shared/components/UomSelect";
import { useProductSearch } from "@/modules/warehouse/moduleApi";
import { formatMoney } from "@/utils/formatters";
import { computeLineValueWithTax } from "./poLineCalc";

export interface POLineInput {
  id: string;
  product_template_id: string | null;
  name: string;
  sku: string | null;
  barcode: string | null;
  brand: string | null;
  image_url: string | null;
  quantity_ordered: number;
  unit_price: string;
  tax_rate: string;
  /**
   * The rate the server stamps when the VAT field is left empty: the
   * product's own rate or the profile's default, as the product search
   * answered. A rate typed on the line still wins.
   */
  effective_tax_rate?: string;
  uom_id: string | null;
  /**
   * The price the last product pick proposed (what the product last cost, in
   * the organization's currency), to tell it from one the reader typed.
   */
  proposed_price?: string;
  /** What that product last cost, to fall back on when no supplier quotes it. */
  recorded_price?: string;
}

interface POLinesSectionProps {
  lines: POLineInput[];
  scanOpen: boolean;
  scanLoading: boolean;
  isCameraActive: boolean;
  scannerError: string | null;
  isTorchOn: boolean;
  onToggleScan: () => void;
  onAddLine: () => void;
  onToggleTorch: () => void;
  onManualCode: (code: string) => void;
  onUpdateData: (id: string, data: Partial<POLineInput>) => void;
  onRemove: (id: string) => void;
  t: (key: string) => string;
  /** The rate the profile stamps on a line with no rate of its own. */
  defaultTaxRate?: string;
  /** Inline "name required" errors keyed by line id. */
  nameErrors?: Record<string, string>;
  /** A line's refused price, keyed by line id. */
  priceErrors?: Record<string, string>;
  currency?: string | null;
  subtotalAmount?: string;
  totalTaxAmount?: string;
  totalAmount?: string;
  subtotalLabel?: string;
  taxAmountLabel?: string;
  totalLabel?: string;
}

function toPOLineUpdates(updates: Partial<LineItem>): Partial<POLineInput> {
  const {
    key: _ignoredKey,
    quantity,
    item_id: _ignoredItemId,
    ...rest
  } = updates;
  const result: Partial<POLineInput> = { ...rest };
  if (quantity !== undefined) {
    result.quantity_ordered = quantity;
  }
  if ("product_template_id" in result && !result.product_template_id) {
    result.effective_tax_rate = undefined;
  }
  return result;
}

export function POLinesSection({
  lines,
  scanOpen,
  scanLoading,
  isCameraActive,
  scannerError,
  isTorchOn,
  onToggleScan,
  onAddLine,
  onToggleTorch,
  onManualCode,
  onUpdateData,
  onRemove,
  t,
  defaultTaxRate,
  nameErrors,
  priceErrors,
  currency,
  subtotalAmount,
  totalTaxAmount,
  totalAmount,
  subtotalLabel,
  taxAmountLabel,
  totalLabel,
}: POLinesSectionProps) {
  const { results, isLoading, search, clearSearch } = useProductSearch();
  const { i18n } = useTranslation(["purchase_orders", "common", "scan"]);
  const hasTorch = useTorchAvailable();
  const dateLang = i18n.language?.substring(0, 2) ?? "en";
  // A recorded price is in the organization's currency; there is no conversion,
  // so an order in another currency proposes nothing rather than the same
  // figure under the wrong currency.
  const organizationCurrency = useOrganizationCurrency();
  const recordedPriceApplies =
    (currency ?? null) === (organizationCurrency ?? null);

  const lineItems = useMemo<LineItem[]>(
    () =>
      lines.map((line) => ({
        key: line.id,
        product_template_id: line.product_template_id,
        name: line.name,
        sku: line.sku,
        barcode: line.barcode,
        brand: line.brand,
        image_url: line.image_url,
        quantity: line.quantity_ordered,
        unit_price: line.unit_price,
        tax_rate: line.tax_rate,
        uom_id: line.uom_id,
      })),
    [lines],
  );

  // the API rejects a line of zero (`quantity_ordered > 0`). Say it on
  // the field rather than after a round trip — an order is often edited to
  // "0 for now", and the reader has no way to know that will not save.
  const lineErrors = useMemo(() => {
    const errors: Record<string, LineItemErrors> = Object.fromEntries(
      lines
        .filter((line) => !(Number(line.quantity_ordered) > 0))
        .map((line) => [line.id, { quantity: t("form.quantityPositive") }]),
    );
    for (const [id, message] of Object.entries(nameErrors ?? {})) {
      errors[id] = { ...errors[id], name: message };
    }
    for (const [id, message] of Object.entries(priceErrors ?? {})) {
      errors[id] = { ...errors[id], unit_price: message };
    }
    return errors;
  }, [lines, t, nameErrors, priceErrors]);

  const labels: LineItemsEditorLabels = {
    lines: t("form.linesSectionEyebrow"),
    addLine: t("form.addLine"),
    scanOpen: t("form.scanOpen"),
    scanClose: t("form.scanClose"),
    scanHint: t("form.scanning"),
    torchOn: t("form.torchOn"),
    torchOff: t("form.torchOff"),
    emptyHint: t("form.addItemsHint"),
    item: t("form.lineProduct"),
    quantity: t("form.lineQuantity"),
    unitColumn: t("form.lineUnit"),
    unitPrice: currency
      ? `${t("form.lineUnitPrice")} (${currency})`
      : t("form.lineUnitPrice"),
    lineValue: t("form.lineSubtotal"),
    taxRate: t("form.lineTaxRate"),
    removeLine: t("form.removeLine"),
    clearProduct: t("common:actions.clear"),
    noResults: t("form.noResults"),
    noResultsAdHoc: t("form.noResultsAdHoc"),
    adHocBadge: t("form.adHocBadge"),
    adHocBadgeTooltip: t("form.adHocBadgeTooltip"),
    scanManualLabel: t("scan:manualInputLabel"),
    scanManualPlaceholder: t("scan:manualInputPlaceholder"),
    scanManualSubmit: t("scan:manualInputSubmit"),
    subtotal: subtotalLabel,
    taxAmount: taxAmountLabel,
    total: totalLabel,
  };

  const renderUomSelect: RenderUomSelect = useCallback(
    (value, onChange, convertibleTo) => (
      <UomSelect
        value={value}
        onChange={(uomId) => onChange(uomId)}
        convertibleTo={convertibleTo}
        compact
      />
    ),
    [],
  );

  const formatLineValue = useCallback(
    (line: LineItem) => {
      const source = lines.find((row) => row.id === line.key);
      const raw = computeLineValueWithTax(
        line.quantity,
        line.unit_price ?? "",
        line.tax_rate || source?.effective_tax_rate || defaultTaxRate || "",
      );
      if (!raw) return "";
      return formatMoney(raw, currency, dateLang);
    },
    [currency, dateLang, defaultTaxRate, lines],
  );

  const handleUpdateLine = (key: string, updates: Partial<LineItem>) => {
    onUpdateData(key, toPOLineUpdates(updates));
  };

  const handleSelectProduct = (key: string, product: LineItemProduct) => {
    const current = lines.find((line) => line.id === key);
    // A price typed on the line stays. One the app proposed from the previous
    // product (still untouched) or an empty one starts from what this product
    // last cost, or from nothing when it has no price.
    const currentPrice = current?.unit_price ?? "";
    const typedByUser =
      currentPrice !== "" && currentPrice !== current?.proposed_price;
    const recorded =
      product.purchase_price != null ? String(product.purchase_price) : "";
    const price = recordedPriceApplies ? recorded : "";
    let startingPrice: Partial<POLineInput> = { recorded_price: recorded };
    if (!typedByUser) {
      startingPrice = { recorded_price: recorded, proposed_price: price };
      if (price !== currentPrice) startingPrice.unit_price = price;
    }
    onUpdateData(key, {
      ...startingPrice,
      effective_tax_rate:
        product.tax_rate != null && product.tax_rate !== ""
          ? String(product.tax_rate)
          : undefined,
      product_template_id: product.product_template_id,
      name: product.name,
      sku: product.sku,
      barcode: product.barcode,
      brand: product.brand,
      image_url: product.image_url,
      uom_id: product.uom_id,
    });
  };

  const totalsReady =
    subtotalAmount !== undefined &&
    totalTaxAmount !== undefined &&
    totalAmount !== undefined;

  return (
    <LineItemsEditor
      lines={lineItems}
      mode="purchase-order"
      features={{
        scan: true,
        valueFields: true,
        taxField: true,
        totals: true,
      }}
      labels={labels}
      lineErrors={lineErrors}
      search={{
        results,
        isLoading,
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
        onToggle: onToggleScan,
        onToggleTorch,
        onManualCode,
      }}
      totals={
        totalsReady
          ? {
              subtotal: subtotalAmount,
              tax: totalTaxAmount,
              total: totalAmount,
            }
          : undefined
      }
      totalsCurrency={currency}
      dateLang={dateLang}
      formatLineValue={formatLineValue}
      onAddLine={onAddLine}
      onRemoveLine={onRemove}
      onUpdateLine={handleUpdateLine}
      onSelectProduct={handleSelectProduct}
    />
  );
}
