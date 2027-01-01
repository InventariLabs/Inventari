import { memo, useEffect, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Package, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { QuantityInput } from "@/components/ui/QuantityInput";
import { SCANNER_KEEP_ATTRIBUTE, FIELD_LABEL_CLASS } from "@/module-sdk";
import { LineItemOptionalPanel } from "./LineItemOptionalPanel";
import { LineItemProductSearch } from "./LineItemProductSearch";
import { useLineItemPicker } from "./useLineItemPicker";
import {
  LineItemValueFieldsDesktop,
  LineItemValueFieldsMobile,
} from "./LineItemValueFields";
import { readerProps } from "./readerProps";
import type {
  LineItem,
  LineItemErrors,
  LineItemProduct,
  LineItemSearchState,
  LineItemsEditorFeatures,
  LineItemsEditorLabels,
  LineItemsMode,
  RenderUomSelect,
} from "./types";
import { formatDate } from "@/utils/formatters";
import { OnHandNote } from "@/modules/shared/components/OnHandNote";

interface LineItemRowProps {
  line: LineItem;
  index: number;
  mode: LineItemsMode;
  features: LineItemsEditorFeatures;
  labels: LineItemsEditorLabels;
  search: LineItemSearchState;
  renderUomSelect: RenderUomSelect;
  gridClass: string;
  isOptionalExpanded: boolean;
  formatLineValue?: (line: LineItem) => string;
  onToggleOptional: () => void;
  onUpdate: (updates: Partial<LineItem>) => void;
  onRemove: () => void;
  /**
   * `chosen` is false for Enter on the match the list highlighted by itself:
   * the product was meant, not that row's batch.
   */
  onSelectProduct: (product: LineItemProduct, chosen: boolean) => void;
  rowTestId?: string;
  optionalPanelTestId?: string;
  error?: LineItemErrors;
  /** The line may name an opened package, so its quantity takes the remainder. */
  allowOpenRemainder?: boolean;
  /** The line draws on the picked record alone. */
  oneRecordPerLine?: boolean;
  /** The money the prices are in: a price is written with its places. */
  currency?: string | null;
  /** What the host draws under the row, if anything (a module's own field). */
  extra?: ReactNode;
}

// The ids shared by a row's controls, its suggestion listbox and the aria
// wiring.
const rowFieldIds = (index: number) => ({
  nameFieldId: `line-item-${index}-name`,
  listboxId: `line-item-${index}-suggestions`,
  quantityFieldId: `line-item-${index}-quantity`,
  unitPriceFieldId: `line-item-${index}-unit-price`,
  taxRateFieldId: `line-item-${index}-tax-rate`,
});

/** The unit a picked product holds the line to; none for a typed one. */
function productUnit(line: LineItem): string | null {
  return line.item_id || line.product_template_id
    ? (line.uom_id ?? null)
    : null;
}

/** What a line keeps of a product once it is unpicked. */
const CLEARED_PRODUCT = {
  item_id: null,
  product_template_id: null,
  sku: null,
  barcode: null,
  brand: null,
  image_url: null,
  onHand: null,
};

/** The chevron that opens or closes a row's optional fields. */
function OptionalToggle({
  expanded,
  labels,
  onToggle,
  buttonSize,
  iconSize,
  className,
}: {
  expanded: boolean;
  labels: LineItemsEditorLabels;
  onToggle: () => void;
  buttonSize: "inline" | "iconSm";
  iconSize: number;
  className: string;
}) {
  const label = expanded
    ? labels.hideOptionalFields
    : labels.showOptionalFields;
  return (
    <Button
      type="button"
      onClick={onToggle}
      variant="ghost"
      size={buttonSize}
      className={className}
      title={label}
      aria-label={label}
    >
      {expanded ? (
        <ChevronUp size={iconSize} />
      ) : (
        <ChevronDown size={iconSize} />
      )}
    </Button>
  );
}

/** Marks the row's fields for a host that hears a hardware scanner. */
function scannerMark(hearsScanner = false) {
  return hearsScanner ? { [SCANNER_KEEP_ATTRIBUTE]: "" } : {};
}

/** The batch, serial and best-before date of a picked product, under its name. */
function LotDetails({
  line,
  labels,
}: {
  line: LineItem;
  labels: LineItemsEditorLabels;
}) {
  const parts = [
    line.batch_number &&
      [labels.batchNumber, line.batch_number].filter(Boolean).join(": "),
    line.serial_number &&
      [labels.serialNumber, line.serial_number].filter(Boolean).join(": "),
    line.expiry_date &&
      [labels.expiryDate, formatDate(line.expiry_date)]
        .filter(Boolean)
        .join(": "),
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return (
    <span className="block break-words text-xs text-on-secondary">
      {parts.join(" · ")}
    </span>
  );
}

/** What stands in place of the name field once a product is picked. */
function LineItemChosenProduct({
  index,
  line,
  labels,
  error,
  oneRecordPerLine,
  onClear,
}: {
  index: number;
  line: LineItem;
  labels: LineItemsEditorLabels;
  error?: string;
  oneRecordPerLine?: boolean;
  onClear: () => void;
}) {
  return (
    <div>
      <div className="flex items-center justify-between group/name">
        <div className="min-w-0 flex-1">
          {(line.sku || line.barcode) && ( // ui-pattern: heavy-weight — the SKU and barcode are codes and the monospace bold is the code treatment the typography table keeps
            <span className="block text-xs font-mono font-bold text-on-secondary tracking-tight mb-0.5">
              {[line.sku, line.barcode].filter(Boolean).join(" / ")}
            </span>
          )}
          <span className="row-name text-sm font-medium text-on block">
            {line.name}
          </span>
          {line.brand && (
            <span className="text-xs text-on-muted">{line.brand}</span>
          )}
          <LotDetails line={line} labels={labels} />
          <OnHandNote
            onHand={line.onHand}
            quantity={line.quantity}
            uomId={line.uom_id}
            oneRecord={oneRecordPerLine}
          />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="iconSm"
          className="-mr-1 text-on-muted transition-opacity hover:text-red-500 hoverable:md:opacity-0 md:group-hover/name:opacity-100 md:group-focus-within/name:opacity-100"
          onClick={onClear}
          title={labels.clearProduct}
          aria-label={labels.clearProduct}
        >
          <X size={14} />
        </Button>
      </div>
      {/* A chosen product replaces the input, and with it the place
                    where the line's error is shown. */}
      {error && (
        <p
          role="alert"
          data-testid={`line-item-product-error-${index}`}
          className="text-xs text-red-600 font-medium mt-0.5"
        >
          {error}
        </p>
      )}
    </div>
  );
}

export const LineItemRow = memo(function LineItemRow({
  line,
  index,
  features,
  labels,
  search,
  renderUomSelect,
  gridClass,
  isOptionalExpanded,
  formatLineValue,
  onToggleOptional,
  onUpdate,
  onRemove,
  onSelectProduct,
  rowTestId,
  optionalPanelTestId,
  error,
  allowOpenRemainder,
  oneRecordPerLine,
  currency,
  extra,
}: LineItemRowProps) {
  const [expiryFieldOpen, setExpiryFieldOpen] = useState(
    Boolean(line.expiry_date),
  );
  const picker = useLineItemPicker({ search, line, onUpdate, onSelectProduct });

  const hasProduct = Boolean(line.item_id || line.product_template_id);
  const lineValue =
    features.valueFields && formatLineValue ? formatLineValue(line) : "";

  useEffect(() => {
    if (line.expiry_date) setExpiryFieldOpen(true);
  }, [line.expiry_date]);

  const ids = rowFieldIds(index);

  return (
    <div
      {...scannerMark(features.hearsScanner)}
      className={cn(
        "rounded-xl border border-border bg-surface p-3 sm:p-4 xl:rounded-none xl:border-x-0 xl:border-b-0 xl:border-t-0 xl:bg-transparent xl:px-4 xl:py-3 transition-all",
        picker.isFocused &&
          "relative z-30 ring-1 ring-primary-500/20 xl:ring-0",
      )}
    >
      <div
        data-testid={rowTestId}
        className={`space-y-3 xl:grid xl:items-center xl:gap-3 xl:space-y-0 ${gridClass}`}
      >
        <div className="flex min-w-0 items-center gap-2.5 xl:min-h-[44px]">
          {line.image_url ? (
            <img
              src={line.image_url}
              alt=""
              loading="lazy"
              className="w-10 h-10 rounded-lg object-cover shrink-0"
            />
          ) : (
            <div className="hidden xl:flex w-10 h-10 rounded-lg bg-surface-raised items-center justify-center shrink-0">
              <Package size={16} className="text-on-muted" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            {hasProduct ? (
              <LineItemChosenProduct
                index={index}
                line={line}
                labels={labels}
                error={error?.name}
                oneRecordPerLine={oneRecordPerLine}
                onClear={() => onUpdate(CLEARED_PRODUCT)}
              />
            ) : (
              <LineItemProductSearch
                index={index}
                line={line}
                features={features}
                labels={labels}
                ids={ids}
                picker={picker}
                error={error?.name}
              />
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            onClick={onRemove}
            aria-label={labels.removeLine}
            className="shrink-0 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20 xl:hidden"
          >
            <Trash2 size={16} />
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-3 xl:contents">
          <QuantityInput
            id={ids.quantityFieldId}
            uomId={line.uom_id}
            unitShownBeside
            required
            label={labels.quantity}
            value={line.quantity}
            onQuantityChange={(quantity) => {
              if (quantity !== null) onUpdate({ quantity });
            }}
            className="px-2 text-center"
            wrapperClassName="xl:space-y-0"
            labelClassName="xl:sr-only"
            error={error?.quantity}
            allowOpenRemainder={allowOpenRemainder}
            {...readerProps(features)}
          />
          <div className="space-y-1.5 xl:space-y-0 xl:self-center">
            {/* A `<span>`, because `renderUomSelect` gives no id for a label's
                `htmlFor`. `block`, because inline it would sit in a taller line
                box and push the select about 8px below the QuantityInput in its
                grid row.

                `xl:sr-only`, because from `xl` up the table grid prints its own
                column headers. */}
            <span className={cn(FIELD_LABEL_CLASS, "xl:sr-only")}>
              {labels.unitColumn}
            </span>
            {renderUomSelect(
              line.uom_id ?? null,
              (uomId) => onUpdate({ uom_id: uomId }),
              productUnit(line),
            )}
          </div>
        </div>

        {features.valueFields && (
          <LineItemValueFieldsDesktop
            line={line}
            features={features}
            labels={labels}
            unitPriceFieldId={ids.unitPriceFieldId}
            taxRateFieldId={ids.taxRateFieldId}
            lineValue={lineValue}
            currency={currency}
            error={error}
            onUpdate={onUpdate}
          />
        )}

        <div className="hidden xl:flex justify-end">
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            onClick={onRemove}
            aria-label={labels.removeLine}
            className="shrink-0 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20"
          >
            <Trash2 size={16} />
          </Button>
        </div>

        {features.optionalFields && (
          <OptionalToggle
            expanded={isOptionalExpanded}
            labels={labels}
            onToggle={onToggleOptional}
            buttonSize="inline"
            iconSize={14}
            className="hidden xl:flex text-on-muted hover:text-on-secondary"
          />
        )}
      </div>

      {features.valueFields && (
        <LineItemValueFieldsMobile
          line={line}
          features={features}
          labels={labels}
          unitPriceFieldId={ids.unitPriceFieldId}
          taxRateFieldId={ids.taxRateFieldId}
          lineValue={lineValue}
          currency={currency}
          error={error}
          onUpdate={onUpdate}
        />
      )}

      {features.optionalFields && (
        <div className="mt-1 flex justify-end xl:hidden">
          <OptionalToggle
            expanded={isOptionalExpanded}
            labels={labels}
            onToggle={onToggleOptional}
            buttonSize="iconSm"
            iconSize={16}
            className="rounded-md text-on-muted hover:text-on-secondary hover:bg-surface-raised/60"
          />
        </div>
      )}

      {features.optionalFields && isOptionalExpanded && (
        <LineItemOptionalPanel
          index={index}
          line={line}
          expiryFieldOpen={expiryFieldOpen}
          labels={labels}
          testId={optionalPanelTestId}
          onUpdate={onUpdate}
          onExpiryToggle={() =>
            setExpiryFieldOpen((v) => {
              if (!v && line.expiry_date) {
                onUpdate({ expiry_date: "" });
              }
              return !v;
            })
          }
        />
      )}

      {/* A host with nothing to add renders nothing, and the empty wrapper
          takes no room. */}
      <div className="empty:hidden xl:pl-14">{extra}</div>
    </div>
  );
});
