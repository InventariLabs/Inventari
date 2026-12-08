import { Input } from "@/components/ui/Input";
import { UnitPriceInput } from "@/modules/shared/components/UnitPrice";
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
  /** The line's refusals; the price field shows its own. */
  error?: LineItemErrors;
  onUpdate: (updates: Partial<LineItem>) => void;
}

export function LineItemValueFieldsDesktop({
  line,
  features,
  labels,
  unitPriceFieldId,
  taxRateFieldId,
  lineValue,
  error,
  onUpdate,
}: LineItemValueFieldsProps) {
  return (
    <>
      <UnitPriceInput
        id={unitPriceFieldId}
        uomId={line.uom_id}
        label={labels.unitPrice}
        // A text field, like the sheet's counts: a number field drops the
        // decimal comma a reader in five of the six languages types.
        type="text"
        value={line.unit_price ?? ""}
        onChange={(unit_price) => onUpdate({ unit_price })}
        error={error?.unit_price}
        className="h-10 px-2 text-right"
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
          onChange={(e) => onUpdate({ tax_rate: e.target.value })}
          className="h-10 px-2 text-right"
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
  error,
  onUpdate,
}: LineItemValueFieldsProps) {
  // Bottoms line the controls up under labels of any height; a message under
  // one of them would push its neighbours down to it.
  return (
    <div className="mt-3 grid grid-cols-2 items-end gap-3 has-[[role=alert]]:items-start sm:grid-cols-3 xl:hidden">
      <UnitPriceInput
        id={`${unitPriceFieldId}-mobile`}
        uomId={line.uom_id}
        label={labels.unitPrice}
        type="text"
        value={line.unit_price ?? ""}
        onChange={(unit_price) => onUpdate({ unit_price })}
        error={error?.unit_price}
        className="h-10 px-2"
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
          onChange={(e) => onUpdate({ tax_rate: e.target.value })}
          className="h-10 px-2"
        />
      )}
      {lineValue && (
        <div className="space-y-1.5">
          <span className="text-xs font-medium uppercase text-on-secondary ml-1 tracking-wide block">
            {labels.lineValue}
          </span>
          <div className="h-10 flex items-center px-2 text-sm font-mono text-on">
            {lineValue}
          </div>
        </div>
      )}
    </div>
  );
}
