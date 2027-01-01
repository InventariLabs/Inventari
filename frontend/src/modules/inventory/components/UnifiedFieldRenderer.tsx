import { useId } from "react";
import { FieldDefinition, CategoryDTO, Uom } from "@/types";
import { makeTDynamic, unitLabel } from "@/lib/i18nHelpers";
import { useTranslation } from "react-i18next";
import {
  getUomCategoryName,
  isPackageCategory,
  useUoms,
} from "@/modules/shared/hooks/useUoms";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { defaultPriceUnit } from "@/modules/shared/lib/priceRate";
import { UomSelect } from "@/modules/shared/components/UomSelect";
import { Input } from "@/components/ui/Input";
import { FIELD_LABEL_CLASS, RequiredStar } from "@/components/ui/fieldLabel";
import { cn } from "@/lib/utils";
import { getPlaceholder, getLabel } from "./FieldRenderers/helpers";
import type { TemplateUnitPrompt } from "@/modules/inventory/hooks/useItemForm";
import { CategoryField } from "./FieldRenderers/CategoryField";
import { UnitField } from "./FieldRenderers/UnitField";
import { UnitLockedHint } from "./FieldRenderers/UnitLockedHint";
import { WeightField } from "./FieldRenderers/WeightField";
import { TextareaField } from "./FieldRenderers/TextareaField";
import { DateField } from "./FieldRenderers/DateField";
import { FileField } from "./FieldRenderers/FileField";
import { DefaultInputField } from "./FieldRenderers/DefaultInputField";
import { BarcodeField } from "./FieldRenderers/BarcodeField";
import { MoneyField } from "./FieldRenderers/MoneyFieldView";
import { MultiSelectField } from "./FieldRenderers/MultiSelectField";
import { SelectField } from "./FieldRenderers/SelectField";
import { BooleanField } from "./FieldRenderers/BooleanField";

interface UnifiedFieldRendererProps {
  fieldDefinitions: FieldDefinition[];
  formData: Record<string, unknown>;
  onChange: (key: string, value: unknown, isMetadata?: boolean) => void;
  onUomChange?: (uomId: string, uom: Uom) => void;
  onFileSelect?: (fieldKey: string, file: File) => void;
  errors?: Record<string, string>;
  className?: string;
  categories?: CategoryDTO[];
  onAddCategory?: () => void;
  onConfigureCategoryFields?: (categoryId: string) => void;
  /** The matched template's unit, shown beside the picker as what the record will get. */
  templateUnit?: TemplateUnitPrompt | null;
  /** The record holds stock: the unit picker is disabled and says why. */
  unitLocked?: boolean;
  /** The product is being added, so there is no stored price a change would move. */
  newProduct?: boolean;
}

/** A refused control: marked, and pointing at the sentence that says why. */
function refusedControl(error: string | undefined, messageId: string) {
  return error
    ? {
        className: "border-red-300 bg-red-50",
        "aria-invalid": true,
        "aria-describedby": messageId,
      }
    : {};
}

/**
 * Whether the control prints its own error, so the wrapper does not print it twice.
 * Mirrors `renderField`'s branches, in order.
 */
function controlSaysItsError(field: FieldDefinition): boolean {
  if (field.key === "category_id" || field.key === "weight") return false;
  if (field.key === "unit") return true;
  if (
    ["textarea", "file", "money", "multi-select", "boolean"].includes(
      field.type,
    )
  ) {
    return false;
  }
  return (
    field.type === "select" || field.type === "date" || field.key === "barcode"
  );
}

export default function UnifiedFieldRenderer({
  fieldDefinitions,
  formData,
  onChange,
  onUomChange,
  onFileSelect,
  errors = {},
  className = "",
  categories = [],
  onAddCategory,
  onConfigureCategoryFields,
  templateUnit = null,
  unitLocked,
  newProduct = false,
}: UnifiedFieldRendererProps) {
  const { t } = useTranslation(["items", "common", "categories"]);
  const tDyn = makeTDynamic(t);
  const { data: uomCategories } = useUoms();
  const organizationCurrency = useOrganizationCurrency();

  const fdUomId = formData.uom_id as string | undefined;

  // The unit the price is per. Under "quantity 10", "45" reads like an invoice total,
  // but it is the rate: valuation layers and AVCO take it per unit, and a production
  // cost is rate × quantity.
  const priceUnit =
    defaultPriceUnit(uomCategories, fdUomId) ??
    uomCategories
      ?.flatMap((category) => category.uoms ?? [])
      .find((uom) => uom.id === fdUomId);
  const unitCategoryName = getUomCategoryName(uomCategories, fdUomId);
  const fdQuantity = formData.quantity as string | undefined;
  const fdMetadata = formData.metadata as Record<string, unknown> | undefined;

  // A stored price's former currency. The input stays in the organization's currency:
  // typing replaces the price and the save moves the record to the current one.
  const formerPriceCurrency =
    organizationCurrency &&
    typeof formData.currency === "string" &&
    formData.currency !== "" &&
    formData.currency !== organizationCurrency &&
    formData.purchase_price != null &&
    formData.purchase_price !== ""
      ? formData.currency
      : null;

  // Per-instance prefix for label targets: the renderer appears several times on a page
  // and again when a modal opens over a form.
  const idPrefix = useId();
  const fieldId = (field: FieldDefinition) => `${idPrefix}${field.key}`;

  // Unit (a picker with no single field) and multi-select (checkboxes) have nothing for
  // `htmlFor`, so plain labels. Category puts the id on its combobox `<button>`.
  const takesFieldId = (field: FieldDefinition) =>
    field.key !== "unit" && field.type !== "multi-select";

  if (!fieldDefinitions || fieldDefinitions.length === 0) return null;

  const visibleFields = fieldDefinitions.filter((f) => f.visible);

  if (visibleFields.length === 0) return null;

  // Name the price's unit, or "per unit" beside ml reads as per millilitre while the
  // field takes per litre.
  const labelOf = (field: FieldDefinition) =>
    field.key === "purchase_price" && priceUnit
      ? t("items:fields.purchasePricePer", {
          unit: unitLabel(t, priceUnit.symbol) || priceUnit.name,
        })
      : getLabel(field, tDyn);

  // An amount the form does not insist on is saved as 0 when left empty: say so
  // before the save does it.
  const emptyAmountId = (field: FieldDefinition) =>
    field.key === "quantity" && !field.required && !fdQuantity
      ? `${fieldId(field)}-empty`
      : undefined;
  const emptyAmountNote = (field: FieldDefinition) => {
    const id = emptyAmountId(field);
    return id ? (
      <p id={id} className="text-xs text-on-muted">
        {t("items:fields.emptyAmountHint")}
      </p>
    ) : null;
  };

  const changesStoredPrice = (field: FieldDefinition) =>
    field.key === "purchase_price" && !newProduct;

  // Group quantity with unit.
  const hasQuantity = visibleFields.some((f) => f.key === "quantity");
  const hasUnit = visibleFields.some((f) => f.key === "unit");
  const shouldGroupQuantityUnit = hasQuantity && hasUnit;

  const renderField = (field: FieldDefinition, id: string) => {
    const isMetadata = field.is_custom !== false;
    let value: unknown;
    if (isMetadata) {
      value = fdMetadata?.[field.key];
    } else {
      value = formData[field.key];
    }
    if (value === undefined || value === null) value = "";

    const handleChange = (val: unknown) => {
      onChange(field.key, val, isMetadata);
    };

    const commonClasses = `w-full px-3 py-2 bg-surface-card border rounded-lg focus:border-ring focus:ring-2 focus:ring-ring/20 transition-all outline-none text-sm font-medium text-on ${
      errors[field.key] ? "border-red-300 bg-red-50" : "border-border"
    }`;

    if (field.key === "category_id") {
      return (
        <CategoryField
          id={id}
          value={String(value)}
          categories={categories}
          onChange={handleChange}
          onAddCategory={onAddCategory}
          onConfigureCategoryFields={onConfigureCategoryFields}
        />
      );
    }

    if (field.key === "weight") {
      return (
        <WeightField
          id={id}
          field={field}
          value={value}
          weightUomId={formData.weight_uom_id as string | undefined}
          quantity={fdQuantity}
          perPackage={isPackageCategory(unitCategoryName)}
          error={errors[field.key]}
          onChange={handleChange}
          onUomChange={(uomId) => onChange("weight_uom_id", uomId, false)}
        />
      );
    }

    if (field.key === "unit") {
      return (
        <UnitField
          uomId={fdUomId}
          error={errors[field.key]}
          locked={unitLocked}
          onChange={(uomId, uom) => {
            onChange("uom_id", uomId, false);
            if (onUomChange) onUomChange(uomId, uom);
          }}
        />
      );
    }

    if (field.type === "textarea") {
      return (
        <TextareaField
          id={id}
          field={field}
          value={value}
          commonClasses={commonClasses}
          error={errors[field.key]}
          onChange={handleChange}
        />
      );
    }

    if (field.type === "date") {
      return (
        <DateField
          id={id}
          field={field}
          value={value}
          error={errors[field.key]}
          onChange={handleChange}
        />
      );
    }

    if (field.type === "file") {
      return (
        <FileField
          id={id}
          field={field}
          value={value}
          commonClasses={commonClasses}
          onFileSelect={onFileSelect}
          onChange={handleChange}
        />
      );
    }

    if (field.type === "money") {
      return (
        <MoneyField
          id={id}
          field={field}
          value={value}
          commonClasses={commonClasses}
          error={errors[field.key]}
          onChange={handleChange}
        />
      );
    }

    if (field.type === "multi-select") {
      return (
        <MultiSelectField
          field={field}
          value={value}
          error={errors[field.key]}
          onChange={handleChange}
        />
      );
    }

    if (field.type === "select") {
      return (
        <SelectField
          id={id}
          field={field}
          value={value}
          error={errors[field.key]}
          onChange={handleChange}
          tDyn={tDyn}
        />
      );
    }

    if (field.type === "boolean") {
      return (
        <BooleanField
          id={id}
          field={field}
          value={value}
          error={errors[field.key]}
          onChange={handleChange}
        />
      );
    }

    if (field.key === "barcode") {
      return (
        <BarcodeField
          id={id}
          field={field}
          value={value}
          error={errors[field.key]}
          onChange={handleChange}
        />
      );
    }

    return (
      <DefaultInputField
        id={id}
        field={field}
        label={labelOf(field)}
        value={value}
        quantity={fdQuantity}
        uomId={fdUomId}
        uomCategories={uomCategories}
        // A former-currency price shows no symbol: the hint names both.
        currency={formerPriceCurrency ? null : organizationCurrency}
        error={errors[field.key]}
        describedBy={emptyAmountId(field)}
        onChange={handleChange}
      />
    );
  };

  return (
    <div
      className={`grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3.5 md:gap-y-5 ${className}`}
    >
      {visibleFields.map((field) => {
        // Weight visibility is decided only in computeFieldDefinitions.

        if (shouldGroupQuantityUnit && field.key === "unit") return null;

        if (shouldGroupQuantityUnit && field.key === "quantity") {
          return (
            <div
              key="grouped-quantity-unit"
              data-field-key="quantity"
              className="md:col-span-1 space-y-1.5"
            >
              <label htmlFor={fieldId(field)} className={FIELD_LABEL_CLASS}>
                {getLabel(field, tDyn)}
              </label>
              <div className="flex items-stretch gap-2">
                <div className="flex-1 relative">
                  <Input
                    id={fieldId(field)}
                    type="number"
                    inputMode="decimal"
                    step="any"
                    // `??`, not `||`: a quantity of 0 must not blank the field.
                    value={fdQuantity ?? ""}
                    onChange={(e) =>
                      onChange("quantity", e.target.value || null, false)
                    }
                    placeholder={getPlaceholder(field, undefined, tDyn)}
                    aria-describedby={emptyAmountId(field)}
                    {...refusedControl(
                      errors.quantity,
                      `${fieldId(field)}-error`,
                    )}
                  />
                </div>
                <div className="w-28 self-stretch">
                  <UomSelect
                    compact
                    value={fdUomId || null}
                    // The save files a product with no unit as pieces.
                    unitWhenUnset="pcs"
                    disabled={unitLocked}
                    onChange={(uomId, uom) => {
                      onChange("uom_id", uomId, false);
                      if (onUomChange) onUomChange(uomId, uom);
                    }}
                  />
                </div>
              </div>
              {emptyAmountNote(field)}
              {/* Say before the save which unit the record lands in. */}
              {templateUnit && (
                <p
                  className="text-xs text-on-muted"
                  data-testid="items-template-unit-hint"
                >
                  {t("items:form.templateUnitHint", {
                    product: templateUnit.productName,
                    unit: unitLabel(t, templateUnit.uomSymbol),
                  })}
                </p>
              )}
              {unitLocked && <UnitLockedHint />}
              {errors.quantity && (
                <p
                  id={`${fieldId(field)}-error`}
                  role="alert"
                  className="text-xs text-red-600 font-medium"
                >
                  {errors.quantity}
                </p>
              )}
            </div>
          );
        }

        return (
          <div
            key={field.key}
            data-field-key={field.key}
            className={cn(
              "space-y-1.5",
              (field.type === "textarea" || field.key === "name") &&
                "md:col-span-2",
            )}
          >
            <label
              htmlFor={takesFieldId(field) ? fieldId(field) : undefined}
              className={FIELD_LABEL_CLASS}
            >
              {labelOf(field)}
              {field.required && <RequiredStar />}
            </label>

            {renderField(field, fieldId(field))}

            {emptyAmountNote(field)}

            {field.helpKey && (
              <p className="text-xs text-on-muted">{tDyn(field.helpKey)}</p>
            )}

            {field.key === "purchase_price" && priceUnit && (
              <p className="text-xs text-on-muted">
                {t("items:fields.purchasePriceUnitHint")}
              </p>
            )}

            {field.key === "purchase_price" && formerPriceCurrency && (
              <p className="text-xs text-on-warning">
                {t("items:fields.purchasePriceCurrencyHint", {
                  stored: formerPriceCurrency,
                  current: organizationCurrency ?? formerPriceCurrency,
                })}
              </p>
            )}

            {changesStoredPrice(field) && (
              <p
                className="text-xs text-on-muted"
                data-testid="purchase-price-stock-hint"
              >
                {t("items:fields.purchasePriceStockHint")}
              </p>
            )}

            {errors[field.key] && !controlSaysItsError(field) && (
              <p className="text-xs text-red-600 font-medium">
                {errors[field.key]}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
