import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/Input";
import { unitLabel } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import { SearchableCombobox } from "@/components/ui/SearchableCombobox";
import { LocationCombobox } from "@/module-sdk";
import { FormSheetFooter } from "@/components/ui/FormSheetFooter";
import { ProductCombobox } from "@/components/ui/ProductCombobox";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import type { CatalogueSearchResult } from "@/modules/warehouse/moduleApi";

export interface RuleFormState {
  id: string | null;
  product: CatalogueSearchResult | null;
  locationId: string;
  minQuantity: string;
  maxQuantity: string;
  safetyStock: string;
  preferredPartnerId: string;
  notes: string;
}

/** One field of the thresholds row: label, input, description and error take
 *  four rows of the grid they share with their neighbours. */
const THRESHOLD_FIELD =
  "grid grid-rows-subgrid row-span-4 gap-y-1.5 space-y-0 [&>label]:self-end";

export const emptyForm: RuleFormState = {
  id: null,
  product: null,
  locationId: "",
  minQuantity: "",
  maxQuantity: "",
  safetyStock: "0",
  preferredPartnerId: "",
  notes: "",
};

interface ReorderRuleFormModalProps {
  open: boolean;
  form: RuleFormState;
  onChange: (form: RuleFormState) => void;
  /**
   * Product search used by the picker. The page owns the concrete API so the
   * modal stays vocabulary-free.
   */
  searchProducts: (q: string) => Promise<CatalogueSearchResult[]>;
  onProductSelected: (product: CatalogueSearchResult) => void;
  partnerOptions: { id: string; name: string }[];
  /** The preferred supplier is looked up on the server as the reader types. */
  onPartnerSearch: (query: string) => void;
  partnersLoading: boolean;
  onSave: () => void;
  onClose: () => void;
  isSaving: boolean;
}

export function ReorderRuleFormModal({
  open,
  form,
  onChange,
  searchProducts,
  onProductSelected,
  partnerOptions,
  onPartnerSearch,
  partnersLoading,
  onSave,
  onClose,
  isSaving,
}: ReorderRuleFormModalProps) {
  const { t } = useTranslation("purchase_orders");

  // Both thresholds have to be above 0, and MIN is the one that matters:
  // it is what makes the rule fire, while MAX is only the level to reach.
  // The star sits on both fields, so a rule is never saved with MIN 0: the
  // engine would skip it, and the row would look like every other one and never
  // produce an alert.
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    if (open) setSubmitted(false);
  }, [open]);

  const positiveError = (raw: string, message: string) => {
    const value = Number(raw);
    return raw.trim() === "" || !Number.isFinite(value) || value <= 0
      ? message
      : undefined;
  };

  const minQuantityError = positiveError(
    form.minQuantity,
    t("reorderRules.minPositive"),
  );
  const maxQuantityError = positiveError(
    form.maxQuantity,
    t("reorderRules.maxPositive"),
  );

  // A MAX below MIN could never be reached: the refusal sits on MAX, in the
  // reader's words, not in a toast quoting the server's field names.
  const maxBelowMinError =
    !minQuantityError &&
    !maxQuantityError &&
    Number(form.maxQuantity) < Number(form.minQuantity)
      ? t("reorderRules.maxBelowMin", {
          min: form.minQuantity,
          max: form.maxQuantity,
        })
      : undefined;
  const locationError = form.locationId
    ? undefined
    : t("reorderRules.locationRequired");
  // The engine fires under the higher of the minimum and the safety stock;
  // a safety stock above the minimum is allowed, so the form says which
  // number the rule will act on instead of leaving "reorder at the minimum"
  // standing beside a rule that fires earlier.
  const safetyAboveMin =
    !minQuantityError &&
    Number.isFinite(Number(form.safetyStock)) &&
    Number(form.safetyStock) > Number(form.minQuantity);
  const productError =
    !form.id && !form.product ? t("reorderRules.productRequired") : undefined;

  const handleSubmit = () => {
    setSubmitted(true);
    if (
      productError ||
      locationError ||
      minQuantityError ||
      maxQuantityError ||
      maxBelowMinError
    )
      return;
    onSave();
  };

  const title = form.id
    ? t("reorderRules.editTitle")
    : t("reorderRules.createTitle");

  // The unit belongs to the selected product; threshold values are plain
  // numbers without it, so carry the localized label next to the fields.
  const unit = unitLabel(t, form.product?.uom_symbol) || undefined;

  return (
    // Same shared dialog as every other modal in these modules — role,
    // aria-modal, focus trap and Escape come with it.
    <Sheet open={open} onClose={onClose} aria-label={title} maxWidth="lg">
      <SheetHeader title={title} onClose={onClose} />
      <SheetBody className="space-y-4 p-5">
        {/* The same picker the price form uses — this file carried a
            byte-for-byte copy of its dropdown. */}
        {!form.id && (
          <ProductCombobox
            focusOnMount
            label={t("reorderRules.product")}
            value={form.product}
            onSelect={onProductSelected}
            onClear={() => onChange({ ...form, product: null })}
            search={searchProducts}
            placeholder={t("productPicker.search")}
            required
            error={submitted ? productError : undefined}
            renderNoResults={(query) => (
              <div className="space-y-1 p-3">
                <p className="text-sm text-on-muted">
                  {t("common:combobox.noResults", { query })}
                </p>
                <p className="text-xs text-on-secondary">
                  {t("productPicker.emptyCatalogHint")}
                </p>
              </div>
            )}
          />
        )}

        <LocationCombobox
          // An edit has no product field above it.
          focusOnMount={!!form.id}
          label={t("reorderRules.location")}
          value={form.locationId}
          onChange={(v) => onChange({ ...form, locationId: v })}
          placeholder={t("reorderRules.selectLocation")}
          title={t("reorderRules.location")}
          required
          error={submitted ? locationError : undefined}
        />

        {/* Each field spans the label, input, description and error rows of one
            shared grid, so a label that wraps to a second line ("Safety
            stock") lowers the inputs of all three together instead of only
            its own, and descriptions of different length cannot shift them. */}
        <div className="grid grid-cols-2 sm:grid-cols-3 items-stretch gap-x-3 gap-y-1.5">
          <Input
            wrapperClassName={THRESHOLD_FIELD}
            label={t("reorderRules.min")}
            aria-required="true"
            description={t("reorderRules.minDescription")}
            suffix={unit}
            type="number"
            min="0"
            value={form.minQuantity}
            error={submitted ? minQuantityError : undefined}
            onChange={(e) => onChange({ ...form, minQuantity: e.target.value })}
          />
          <Input
            wrapperClassName={THRESHOLD_FIELD}
            label={t("reorderRules.max")}
            aria-required="true"
            description={t("reorderRules.maxDescription")}
            suffix={unit}
            type="number"
            min="0"
            value={form.maxQuantity}
            error={
              submitted ? (maxQuantityError ?? maxBelowMinError) : undefined
            }
            onChange={(e) => onChange({ ...form, maxQuantity: e.target.value })}
          />
          <Input
            // A third of a phone is narrower than this label's longest word.
            wrapperClassName={cn(
              THRESHOLD_FIELD,
              "col-span-2 mt-2.5 sm:col-span-1 sm:mt-0",
            )}
            label={t("reorderRules.safety")}
            description={
              safetyAboveMin
                ? t("reorderRules.safetyAboveMin", {
                    safety: unit
                      ? `${form.safetyStock} ${unit}`
                      : form.safetyStock,
                  })
                : t("reorderRules.safetyDescription")
            }
            suffix={unit}
            type="number"
            min="0"
            value={form.safetyStock}
            onChange={(e) => onChange({ ...form, safetyStock: e.target.value })}
          />
        </div>
        {/* No product yet, so no unit to put beside the three fields. */}
        {!form.id && !form.product && (
          <p className="text-xs text-on-muted">{t("reorderRules.unitHint")}</p>
        )}

        <SearchableCombobox
          label={t("reorderRules.preferredPartner")}
          value={form.preferredPartnerId}
          onChange={(v) => onChange({ ...form, preferredPartnerId: v })}
          placeholder={t("reorderRules.none")}
          searchPlaceholder={t("form.searchPartner")}
          options={partnerOptions}
          onSearchChange={onPartnerSearch}
          loading={partnersLoading}
          clearable
          clearLabel={t("reorderRules.none")}
        />

        <Input
          label={t("reorderRules.notes")}
          value={form.notes}
          onChange={(e) => onChange({ ...form, notes: e.target.value })}
        />
      </SheetBody>

      {/* One footer row, owned by the component (§4.3), so it stays in view
          while the form scrolls. */}
      <FormSheetFooter
        isPending={isSaving}
        lineCount={0}
        cancelText={t("common:form.cancel")}
        submitText={t("common:actions.save")}
        onCancel={onClose}
        onSubmit={handleSubmit}
      />
    </Sheet>
  );
}
