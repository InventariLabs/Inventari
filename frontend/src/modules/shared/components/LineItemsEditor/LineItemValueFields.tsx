import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/Input";
import { UnitPriceInput } from "@/modules/shared/components/UnitPrice";
import { SCANNER_KEEP_ATTRIBUTE } from "@/module-sdk";
import type {
  LineItem,
  LineItemErrors,
  LineItemsEditorFeatures,
  LineItemsEditorLabels,
} from "./types";

interface LineItemValueFieldsProps {
  line: LineItem;
  features: LineItemsEditorFeatures;
  labels: LineItemsEditorLabels;
  unitPriceFieldId: string;
  taxRateFieldId: string;
  lineValue: string;
  /** The money the price is in, for the places it is written with. */
  currency?: string | null;
  /** The line's refusals; the price field shows its own. */
  error?: LineItemErrors;
  onUpdate: (updates: Partial<LineItem>) => void;
}

const readerProps = (features: LineItemsEditorFeatures) =>
  features.hardwareScan && { [SCANNER_KEEP_ATTRIBUTE]: "" };

export function LineItemValueFieldsDesktop({
  line,
  features,
  labels,
  unitPriceFieldId,
  taxRateFieldId,
  lineValue,
  currency,
  error,
  onUpdate,
}: LineItemValueFieldsProps) {
  return (
    <>
      <UnitPriceInput
        id={unitPriceFieldId}
        uomId={line.uom_id}
        currency={currency}
        label={labels.unitPrice}
        // A text field, like the sheet's counts: a number field drops the
        // decimal comma a reader in five of the six languages types.
        type="text"
        value={line.unit_price ?? ""}
        onChange={(unit_price) => onUpdate({ unit_price })}
        error={error?.unit_price}
        {...readerProps(features)}
        className="px-2 text-right"
        wrapperClassName="hidden xl:block xl:space-y-0"
        labelClassName="xl:sr-only"
      />
      {features.taxField && (
        <Input
          id={taxRateFieldId}
          type="number"
          min={0}
          max={100}
          step="0.01"
          label={labels.taxRate}
          placeholder={labels.taxRatePlaceholder}
          value={line.tax_rate ?? ""}
          {...readerProps(features)}
          onChange={(e) => onUpdate({ tax_rate: e.target.value })}
          className="px-2 text-right"
          wrapperClassName="hidden xl:block xl:space-y-0"
          labelClassName="xl:sr-only"
        />
      )}
      <div className="hidden xl:flex xl:items-center xl:justify-end xl:h-10 xl:px-2 xl:text-sm xl:font-mono xl:text-on">
        {lineValue || "—"}
      </div>
    </>
  );
}

export function LineItemValueFieldsMobile({
  line,
  features,
  labels,
  unitPriceFieldId,
  taxRateFieldId,
  lineValue,
  currency,
  error,
  onUpdate,
}: LineItemValueFieldsProps) {
  return (
    <div className="field-row mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:hidden">
      <UnitPriceInput
        id={`${unitPriceFieldId}-mobile`}
        uomId={line.uom_id}
        currency={currency}
        label={labels.unitPrice}
        type="text"
        value={line.unit_price ?? ""}
        onChange={(unit_price) => onUpdate({ unit_price })}
        error={error?.unit_price}
        {...readerProps(features)}
        className="px-2"
        // The whole row on a phone: beside a second field, "4200.00" and its
        // "PLN / kg" do not both fit.
        wrapperClassName="col-span-2 sm:col-span-1"
      />
      {features.taxField && (
        <Input
          id={`${taxRateFieldId}-mobile`}
          type="number"
          min={0}
          max={100}
          step="0.01"
          label={labels.taxRate}
          placeholder={labels.taxRatePlaceholder}
          value={line.tax_rate ?? ""}
          {...readerProps(features)}
          onChange={(e) => onUpdate({ tax_rate: e.target.value })}
          className="px-2"
        />
      )}
      {lineValue && (
        // Beside a price and a tax rate it is alone in a phone's second row.
        <div
          className={cn(
            "space-y-1.5",
            features.taxField && "max-sm:col-span-2",
          )}
        >
          <span className="text-xs font-medium uppercase text-on-secondary tracking-wide block">
            {labels.lineValue}
          </span>
          <div className="h-11 md:h-10 flex items-center px-2 text-sm font-mono text-on">
            {lineValue}
          </div>
        </div>
      )}
    </div>
  );
}
