import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { LineItemSearchDropdown } from "./LineItemSearchDropdown";
import { readerProps } from "./readerProps";
import type {
  LineItem,
  LineItemsEditorFeatures,
  LineItemsEditorLabels,
} from "./types";
import type { useLineItemPicker } from "./useLineItemPicker";

/** The name field of a line with no product yet, and what it suggests. */
export function LineItemProductSearch({
  index,
  line,
  features,
  labels,
  ids,
  picker,
  error,
}: {
  index: number;
  line: LineItem;
  features: LineItemsEditorFeatures;
  labels: LineItemsEditorLabels;
  ids: { nameFieldId: string; listboxId: string };
  picker: ReturnType<typeof useLineItemPicker>;
  error?: string;
}) {
  const optionId = (optionIndex: number) =>
    `${ids.listboxId}-option-${optionIndex}`;
  const fieldBoxId = `${ids.nameFieldId}-box`;

  return (
    <div className="flex min-w-0 items-center gap-2">
      {/* The list hangs under the whole field, so its message stays in sight. */}
      <div id={fieldBoxId} className="relative min-w-0 flex-1">
        {(line.sku || line.barcode) && (
          <div className="absolute -top-[22px] right-2 z-10 flex items-center gap-1.5">
            <span className="rounded border border-border bg-surface-raised px-1 py-px text-[10px] font-mono font-bold text-on-secondary tracking-tight">
              {[line.sku, line.barcode].filter(Boolean).join(" / ")}
            </span>
          </div>
        )}
        <Input
          id={ids.nameFieldId}
          type="text"
          role="combobox"
          // The placeholder is gone after the first keystroke; the
          // name stays.
          aria-label={labels.item}
          aria-autocomplete="list"
          aria-expanded={picker.suggestionsOpen}
          aria-controls={picker.suggestionsOpen ? ids.listboxId : undefined}
          aria-activedescendant={
            picker.suggestionsOpen && picker.selectedIndex >= 0
              ? optionId(picker.selectedIndex)
              : undefined
          }
          required
          value={line.name}
          onChange={(event) => picker.handleSearchChange(event.target.value)}
          onKeyDown={picker.handleKeyDown}
          onFocus={picker.handleFocus}
          onBlur={picker.handleBlur}
          placeholder={labels.item}
          className="px-2 font-medium"
          error={error}
          {...readerProps(features)}
        />

        {picker.panelOpen && (
          <LineItemSearchDropdown
            {...picker.dropdown}
            noResultsLabel={labels.noResults}
            adHocLabel={labels.noResultsAdHoc}
            inStockLabel={labels.inStock}
            expiryLabel={labels.expiryLabel}
            storageLabel={labels.storageLabel}
            addedLabel={labels.addedLabel}
            anchorId={fieldBoxId}
            anchorError={error}
            listboxId={ids.listboxId}
            optionId={optionId}
          />
        )}
      </div>
      {labels.adHocBadge && line.name.trim() !== "" && (
        <Badge
          variant="warning"
          data-testid={`line-item-adhoc-badge-${index}`}
          title={labels.adHocBadgeTooltip}
          aria-label={labels.adHocBadgeTooltip}
          className="shrink-0 cursor-default whitespace-nowrap"
        >
          {labels.adHocBadge}
        </Badge>
      )}
    </div>
  );
}
