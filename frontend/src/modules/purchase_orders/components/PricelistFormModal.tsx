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
 * A blank price list entry. The currency is left to the caller, which fills in
 * the organization's own: hardcoding "USD" here put dollar prices onto the
 * order lines of organizations that trade in something else.
 *
 * `validFrom` is saved, not just shown, so it is the reader's own day —
 * `toISOString()` answers in UTC, which around midnight is yesterday or
 * tomorrow. It is also read each time the form opens, never once at module
 * load: a tab left open past midnight would otherwise save yesterday.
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
 * What the price field is called: the unit the figure is typed in, which the
 * saved row shows after "/". A gram product's price is asked per kilogram, so
 * the name follows the unit the field asks in, not the stored one; until the
 * catalogue answers, the figure is the stored rate and the product's own
 * symbol names it.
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
  /**
   * Product search used by the picker. The page owns the concrete API so the
   * modal stays vocabulary-free.
   */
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

  // The API rejects these before they ever reach a row, so the form says the
  // same thing before the request leaves the browser. Errors are
  // derived from the form, so fixing a field clears its own message.
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    if (open) setSubmitted(false);
  }, [open]);

  // The unit the entry stores: the minimum quantity is counted in it.
  const unit = unitLabel(t, form.product?.uom_symbol) || undefined;

  // The unit the price field asks in, named in the label so a pack's price is
  // not taken for a kilogram's.
  const priceLabel = priceFieldLabel(t, form.product, uomCategories);

  const productError =
    !form.id && !form.product ? t("pricelist.productRequired") : undefined;

  // The pricelist column keeps four places; a kilogram price for a gram
  // product can have more once it is restated, so the stored figure takes the
  // column's own precision.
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
    // Sheet carries what a hand-rolled div could not: role="dialog",
    // aria-modal, a focus trap and Escape-to-close.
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

        {/* One column on a phone: two 44px fields side by side inside a sheet
            left each about 130px wide, and a date reads as "12 Sep…". */}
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

      {/* The footer is the component's, not this file's: a hand-rolled row of
          two `size="sm"` buttons scrolled away with the form and split the
          dialog down the middle on a phone (§4.3). */}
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
