import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { UnitPriceInput } from "@/modules/shared/components/UnitPrice";
import { DateInput } from "@/components/ui/DateInput";
import { FormSheetFooter } from "@/components/ui/FormSheetFooter";
import { ProductCombobox } from "@/components/ui/ProductCombobox";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import { CURRENCY_CODES, currencyLabel } from "@/lib/currencies";
import { todayIso } from "@/utils/formatters";
import { QUANTITY_STEP } from "@/module-sdk";
import { unitLabel } from "@/lib/i18nHelpers";
import { useUoms } from "@/modules/shared/hooks/useUoms";
import { defaultPriceUnit } from "@/modules/shared/lib/priceRate";
import type { CatalogueSearchResult } from "@/modules/warehouse/moduleApi";
import type { UomCategory } from "@/types";

export interface PricelistFormState {
  id: string | null;
  product: CatalogueSearchResult | null;
  unitPrice: string;
  currency: string;
  minQuantity: string;
  validFrom: string;
  validTo: string;
  notes: string;
}

/**
 * The caller fills the currency with the organization's own. `validFrom` is
 * saved, so it is the reader's local day (`toISOString()` is UTC), read on each
 * open: a tab may stay open past midnight.
 */
export const emptyForm = (): PricelistFormState => ({
  id: null,
  product: null,
  unitPrice: "",
  currency: "",
  minQuantity: "",
  validFrom: todayIso(),
  validTo: "",
  notes: "",
});

/**
 * Names the unit the figure is typed in (a gram product is priced per kilogram);
 * until the catalogue answers, the stored rate and the product's own symbol.
 */
function priceFieldLabel(
  t: TFunction<"purchase_orders">,
  product: CatalogueSearchResult | null,
  categories: UomCategory[] | undefined,
): string {
  const unit = unitLabel(
    t,
    defaultPriceUnit(categories, product?.uom_id)?.symbol ??
      product?.uom_symbol,
  );
  return unit ? t("pricelist.pricePerUnit", { unit }) : t("pricelist.price");
}

interface PricelistFormModalProps {
  open: boolean;
  form: PricelistFormState;
  onChange: (form: PricelistFormState) => void;
  /** The page owns the concrete API, so the modal stays vocabulary-free. */
  searchProducts: (q: string) => Promise<CatalogueSearchResult[]>;
  onProductSelected: (product: CatalogueSearchResult) => void;
  onSave: () => void;
  onClose: () => void;
  isSaving: boolean;
}

export function PricelistFormModal({
  open,
  form,
  onChange,
  searchProducts,
  onProductSelected,
  onSave,
  onClose,
  isSaving,
}: PricelistFormModalProps) {
  const { t, i18n } = useTranslation("purchase_orders");
  const { data: uomCategories } = useUoms();

  // The API's rejections, said before sending; derived from the form, so fixing a
  // field clears its message.
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    if (open) setSubmitted(false);
  }, [open]);

  // The unit the entry stores: the minimum quantity is counted in it.
  const unit = unitLabel(t, form.product?.uom_symbol) || undefined;

  // Named in the label, so a pack's price is not taken for a kilogram's.
  const priceLabel = priceFieldLabel(t, form.product, uomCategories);

  const productError =
    !form.id && !form.product ? t("pricelist.productRequired") : undefined;

  // The column keeps four places; a kilogram price restated per gram can have
  // more, so round to the column's precision.
  const storedUnitPrice = (typed: string) => {
    if (typed.trim() === "") return typed;
    const value = Number(typed);
    return Number.isFinite(value) ? String(Number(value.toFixed(4))) : typed;
  };

  const unitPrice = Number(form.unitPrice);
  const unitPriceError =
    form.unitPrice.trim() === "" ||
    !Number.isFinite(unitPrice) ||
    unitPrice <= 0
      ? t("pricelist.unitPricePositive")
      : undefined;

  const minQuantity = Number(form.minQuantity);
  const minQuantityError =
    form.minQuantity.trim() !== "" &&
    (!Number.isFinite(minQuantity) || minQuantity <= 0)
      ? t("pricelist.minQuantityPositive")
      : undefined;

  const validToError =
    form.validFrom.trim() !== "" &&
    form.validTo.trim() !== "" &&
    form.validTo < form.validFrom
      ? t("pricelist.validToInvalid")
      : undefined;

  const hasErrors = !!(
    productError ||
    unitPriceError ||
    minQuantityError ||
    validToError
  );

  const handleSubmit = () => {
    setSubmitted(true);
    if (hasErrors) return;
    onSave();
  };

  const title = form.id ? t("pricelist.editTitle") : t("pricelist.createTitle");

  return (
    // Sheet brings role="dialog", aria-modal, the focus trap and Escape.
    <Sheet open={open} onClose={onClose} aria-label={title} maxWidth="lg">
      <SheetHeader title={title} onClose={onClose} />
      <SheetBody className="space-y-4 p-5">
        {!form.id && (
          <ProductCombobox
            label={t("pricelist.product")}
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

        {/* One column on a phone: two leave about 130px each, truncating
        dates. */}
        <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-2">
          <UnitPriceInput
            label={priceLabel}
            aria-required="true"
            value={form.unitPrice}
            uomId={form.product?.uom_id}
            currency={form.currency}
            error={submitted ? unitPriceError : undefined}
            onChange={(unitPrice) =>
              onChange({ ...form, unitPrice: storedUnitPrice(unitPrice) })
            }
          />
          <NativeSelect
            label={t("pricelist.currency")}
            value={form.currency}
            onChange={(e) => onChange({ ...form, currency: e.target.value })}
          >
            <option value="">{t("pricelist.currencyPlaceholder")}</option>
            {CURRENCY_CODES.map((code) => (
              <option key={code} value={code}>
                {code} — {currencyLabel(code, i18n.language)}
              </option>
            ))}
          </NativeSelect>
          <Input
            label={t("pricelist.minQuantity")}
            type="number"
            min="0"
            step={QUANTITY_STEP}
            value={form.minQuantity}
            suffix={unit}
            error={submitted ? minQuantityError : undefined}
            onChange={(e) => onChange({ ...form, minQuantity: e.target.value })}
          />
          <DateInput
            label={t("pricelist.validFrom")}
            value={form.validFrom}
            onChange={(value) => onChange({ ...form, validFrom: value })}
          />
          <div className="space-y-1.5">
            <DateInput
              label={t("pricelist.validTo")}
              value={form.validTo}
              min={form.validFrom || undefined}
              error={submitted ? validToError : undefined}
              onChange={(value) => onChange({ ...form, validTo: value })}
            />
          </div>
        </div>

        <Input
          label={t("pricelist.notes")}
          value={form.notes}
          onChange={(e) => onChange({ ...form, notes: e.target.value })}
        />
      </SheetBody>

      {/* The shared footer stays in view and does not split on a phone
      (§4.3). */}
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
