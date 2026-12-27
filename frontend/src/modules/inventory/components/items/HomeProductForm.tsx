import { useEffect, useRef, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/Button";
import { DateInput, type DatePresetId } from "@/components/ui/DateInput";
import { FIELD_LABEL_CLASS } from "@/components/ui/fieldLabel";
import { Input } from "@/components/ui/Input";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { unitLabel } from "@/lib/i18nHelpers";
import { LocationCombobox, HelpField } from "@/module-sdk";
import { UomSelect } from "@/modules/shared/components/UomSelect";
import { findUom, useUoms } from "@/modules/shared/hooks/useUoms";
import { focusFirstInvalidField } from "@/modules/inventory/utils/focusFirstInvalidField";
import { cn } from "@/lib/utils";
import type { FieldDefinition } from "@/types";
import { currencySymbol } from "@/utils/formatters";
import UnifiedFieldRenderer from "../UnifiedFieldRenderer";
import ExistingProductSuggestions from "./ExistingProductSuggestions";
import { ManageLocationsLink } from "./ManageLocationsLink";
import { PhotoTile } from "./PhotoTile";
import { OtherBarcodes } from "./OtherBarcodes";
import type { ProductFormContentProps } from "./ProductFormContent";
import { asksShelfLife } from "./ShelfLifeSection";

/** The fields that stand above the fold; a refusal elsewhere opens it. */
const MAIN_FIELDS = ["name", "category_id", "unit"];
const MAIN_WHEN_NEW = [
  "quantity",
  "location_id",
  "expiry_date",
  "purchase_price",
];
/** The fields this form draws itself rather than through the renderer. */
const DRAWN_HERE = ["name", "location_id", "expiry_date", "sku", "description"];

/** The box of one field, with the sentence that says why it was refused. */
function Field({
  name,
  error,
  className,
  children,
}: {
  name: string;
  error?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div data-field-key={name} className={className}>
      {children}
      {error && (
        <p role="alert" className="mt-1.5 text-xs font-medium text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

/** A number of days under its own label, with a "?" where it needs one. */
function DaysField({
  name,
  label,
  help,
  value,
  onChange,
  disabled,
}: {
  name: string;
  label: string;
  help?: string;
  value: string;
  onChange: ProductFormContentProps["onChange"];
  disabled?: boolean;
}) {
  const { t } = useTranslation("items");
  const input = (
    <Input
      id={name}
      type="number"
      inputMode="numeric"
      min={1}
      max={36500}
      step={1}
      suffix={t("shelfLife.days")}
      value={value}
      onChange={(e) => onChange(name, e.target.value)}
      onWheel={(e) => e.currentTarget.blur()}
      disabled={disabled}
    />
  );
  return (
    <Field name={name}>
      {help ? (
        <HelpField label={label} help={help} htmlFor={name}>
          {input}
        </HelpField>
      ) : (
        <>
          <label htmlFor={name} className={FIELD_LABEL_CLASS}>
            {label}
          </label>
          <div className="mt-1.5">{input}</div>
        </>
      )}
    </Field>
  );
}

/** What the whole amount of a new product cost. */
function PriceField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: ProductFormContentProps["onChange"];
  error?: string;
}) {
  const { t } = useTranslation("items");
  const currency = useOrganizationCurrency();
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 md:gap-5">
      <Field name="purchase_price">
        <Input
          id="purchase_price"
          label={t("home.price")}
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          suffix={currencySymbol(currency)}
          placeholder={t("packs.pricePlaceholder")}
          value={value}
          onChange={(e) => onChange("purchase_price", e.target.value)}
          onWheel={(e) => e.currentTarget.blur()}
          error={error}
        />
      </Field>
    </div>
  );
}

/** What an existing product is: its category, its unit, how long it keeps. */
function ProductRow({
  category,
  hasUnit,
  uomId,
  onChange,
  unitError,
  unitLocked,
  keeps,
}: {
  category: React.ReactNode;
  hasUnit: boolean;
  uomId: string | undefined;
  onChange: ProductFormContentProps["onChange"];
  unitError?: string;
  unitLocked?: boolean;
  keeps: React.ReactNode;
}) {
  const { t } = useTranslation("items");
  return (
    <div className="grid grid-cols-1 items-start gap-3.5 md:gap-5 md:grid-cols-2">
      {category}
      {hasUnit && (
        <Field name="unit">
          <HelpField label={t("home.countedIn")} help={t("home.helpUnit")}>
            <UomSelect
              value={uomId || null}
              onChange={(id) => onChange("uom_id", id, false)}
              error={unitError}
              disabled={unitLocked}
            />
          </HelpField>
        </Field>
      )}
      {keeps}
    </div>
  );
}

/** The product's own numbers: when to warn, and how long it keeps. */
function KeptNumbers({
  unit,
  text,
  onChange,
  errors,
  shelfLife,
  days,
}: {
  unit: string;
  text: (key: string) => string;
  onChange: ProductFormContentProps["onChange"];
  errors: Record<string, string>;
  /** Whether the product is asked how long it keeps. */
  shelfLife: boolean;
  days: (name: string, label: string, help: string) => React.ReactNode;
}) {
  const { t } = useTranslation("items");
  return (
    <>
      <Field name="min_quantity">
        <HelpField
          label={t("home.alertBelow")}
          help={t("home.helpAlert")}
          htmlFor="min_quantity"
        >
          <Input
            id="min_quantity"
            type="number"
            min="0"
            step="0.01"
            suffix={unit || undefined}
            placeholder={t("home.alertPlaceholder")}
            value={text("min_quantity")}
            onChange={(e) => onChange("min_quantity", e.target.value)}
            onWheel={(e) => e.currentTarget.blur()}
            error={errors.min_quantity}
          />
        </HelpField>
      </Field>
      {shelfLife &&
        days(
          "opened_shelf_life_days",
          t("home.afterOpening"),
          t("home.helpOpened"),
        )}
      {shelfLife &&
        days(
          "frozen_shelf_life_days",
          t("home.inFreezer"),
          t("home.helpFrozen"),
        )}
    </>
  );
}

/** The part of the form a person opens only when they want it. */
function MoreDetails({
  open,
  onToggle,
  isNew,
  shelfLife,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  isNew: boolean;
  /** Whether the product is asked how long it keeps. */
  shelfLife: boolean;
  children: React.ReactNode;
}) {
  const { t } = useTranslation("items");
  const editSummary = shelfLife
    ? t("home.moreSummary")
    : t("home.moreSummaryNotFood");
  const summary = isNew ? t("home.moreSummaryNew") : editSummary;
  return (
    <div className="border-t border-border">
      <Button
        type="button"
        variant="ghost"
        size="content"
        className="min-h-touch w-full justify-between gap-3 px-0 py-3 text-left"
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className="min-w-0">
          <span className="text-sm font-medium text-on">
            {t("home.moreDetails")}
          </span>
          {!open && (
            <span className="ml-2 text-sm font-normal text-on-secondary">
              {summary}
            </span>
          )}
        </span>
        <ChevronDown
          size={18}
          aria-hidden="true"
          className={cn("shrink-0 transition-transform", open && "rotate-180")}
        />
      </Button>
      {/* Hidden rather than removed: what a module draws here keeps its state. */}
      <div className="space-y-3.5 md:space-y-5 pt-2" hidden={!open}>
        {children}
      </div>
    </div>
  );
}

/** The fold opens for a refusal inside it, and the cursor goes there. */
function useFoldOpen(
  errors: Record<string, string>,
  mainFields: string[],
  initiallyOpen: boolean,
) {
  const [open, setOpen] = useState(initiallyOpen);
  const answered = useRef(errors);
  useEffect(() => {
    if (answered.current === errors) return;
    const refused = Object.keys(errors).filter((key) => key !== "submit");
    const folded = refused.filter((key) => !mainFields.includes(key));
    if (folded.length > 0 && !open) {
      setOpen(true);
      return;
    }
    answered.current = errors;
    if (folded.length > 0 && folded.length === refused.length) {
      focusFirstInvalidField(folded);
    }
  }, [errors, mainFields, open]);
  return { open, toggle: () => setOpen((was) => !was) };
}

/**
 * The product form of a home: what a person at home knows about a thing stands
 * in front, everything else under "More details".
 *
 * A new product asks how much, until when, where and what it cost. An existing
 * one asks about the product; the facts of the pack it was opened on wait under
 * the fold, as the card changes them pack by pack.
 */
export default function HomeProductForm({
  formData,
  onChange,
  onFileSelect,
  onImageSelect,
  errors,
  fieldDefinitions,
  categories,
  categoriesFailure,
  onAddCategory,
  imagePreview,
  setImagePreview,
  storageGate,
  onAddStorage,
  templateUnit,
  unitLocked,
  suggestExistingProducts = false,
  readOnly = false,
  product,
  moreExtra,
  openMore = false,
}: ProductFormContentProps) {
  const { t } = useTranslation(["items", "common"]);
  const { data: uomCategories } = useUoms();
  const isNew = product === undefined;
  const mainFields = isNew ? [...MAIN_FIELDS, ...MAIN_WHEN_NEW] : MAIN_FIELDS;
  const { open, toggle } = useFoldOpen(errors, mainFields, openMore);

  const shown = (key: string) =>
    fieldDefinitions.find((f) => f.key === key && f.visible);
  const pick = (...keys: string[]) =>
    fieldDefinitions.filter((f) => keys.includes(f.key));
  const renderer = (fields: FieldDefinition[], className?: string) => (
    <UnifiedFieldRenderer
      fieldDefinitions={fields}
      formData={formData}
      onChange={onChange}
      onFileSelect={onFileSelect}
      errors={errors}
      categories={categories}
      onAddCategory={onAddCategory}
      templateUnit={templateUnit}
      unitLocked={unitLocked}
      className={className}
    />
  );

  const uomId = formData.uom_id as string | undefined;
  const unit = unitLabel(t, findUom(uomCategories, uomId)?.symbol);
  const text = (key: string) => (formData[key] as string | undefined) ?? "";

  const storage = (
    <Field name="location_id" error={errors.location_id}>
      <LocationCombobox
        id="storage-combobox"
        label={t("itemStorage")}
        required
        scope={{ purpose: "stock" }}
        value={text("location_id")}
        onChange={(id) => onChange("location_id", id)}
        placeholder={t("selectStorage")}
        searchPlaceholder={t("common:search")}
        emptyMessage={t("common:noResults")}
        title={t("itemStorage")}
        creatable={!readOnly}
        onCreateNew={onAddStorage}
        createLabel={onAddStorage ? t("addStorage") : undefined}
      />
      {storageGate && <div className="mt-1.5">{storageGate}</div>}
      <div className="mt-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 md:mt-1.5">
        {onAddStorage && !storageGate && (
          <Button
            type="button"
            variant="link"
            size="sm"
            onClick={() => onAddStorage("")}
            leftIcon={<Plus size={14} />}
            className="mr-auto gap-1 whitespace-nowrap px-0 text-on-primary"
          >
            {t("addStorage")}
          </Button>
        )}
        {!readOnly && (
          <ManageLocationsLink locationId={text("location_id") || undefined} />
        )}
      </div>
    </Field>
  );

  const expiry = shown("expiry_date");
  const shelfLife = asksShelfLife(formData, Boolean(expiry), product?.stored);
  const bestBefore = expiry && (
    <Field name="expiry_date">
      <DateInput
        label={t("packs.bestBefore")}
        value={text("expiry_date")}
        onChange={(value) => onChange("expiry_date", value)}
        placeholder={t("home.datePlaceholder")}
        presets={expiry.date_presets as DatePresetId[] | undefined}
        error={errors.expiry_date}
      />
    </Field>
  );

  const days = (name: string, label: string, help?: string) => (
    <DaysField
      name={name}
      label={label}
      help={help}
      value={text(name)}
      onChange={onChange}
      disabled={product?.shared}
    />
  );

  return (
    <div className="space-y-3.5 md:space-y-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        {setImagePreview && (
          <PhotoTile
            preview={imagePreview ?? null}
            readOnly={readOnly}
            onPreview={setImagePreview}
            onImageSelect={onImageSelect}
            caption={t("home.photo")}
          />
        )}
        <Field name="name" className="min-w-0 flex-1">
          <Input
            id="name"
            label={t("home.name")}
            required
            value={text("name")}
            onChange={(e) => onChange("name", e.target.value)}
            placeholder={t("home.namePlaceholder")}
            error={errors.name}
          />
          {suggestExistingProducts && (
            <ExistingProductSuggestions
              name={text("name")}
              onPick={(picked) => {
                onChange("name", picked);
                document.getElementById("name")?.focus();
              }}
            />
          )}
        </Field>
      </div>

      {categoriesFailure && (
        <InlineQueryError
          error={categoriesFailure.error}
          onRetry={categoriesFailure.retry}
          message={t("categoriesUnavailable")}
        />
      )}

      {isNew ? (
        <>
          <div className="grid grid-cols-1 gap-3.5 md:gap-5 md:grid-cols-2">
            {renderer(
              pick("quantity", "unit").map((f) =>
                f.key === "quantity"
                  ? { ...f, label: "items:packs.howMuch" }
                  : f,
              ),
              "md:!grid-cols-1",
            )}
            {bestBefore}
          </div>
          <div className="grid grid-cols-1 items-start gap-3.5 md:gap-5 md:grid-cols-2">
            {storage}
            {renderer(pick("category_id"), "md:!grid-cols-1")}
          </div>
          {shown("purchase_price") && (
            <PriceField
              value={text("purchase_price")}
              onChange={onChange}
              error={errors.purchase_price}
            />
          )}
        </>
      ) : (
        <ProductRow
          category={renderer(pick("category_id"), "md:!grid-cols-1")}
          hasUnit={Boolean(shown("unit"))}
          uomId={uomId}
          onChange={onChange}
          unitError={errors.unit}
          unitLocked={unitLocked}
          keeps={shelfLife && days("shelf_life_days", t("home.usuallyKeeps"))}
        />
      )}

      <MoreDetails
        open={open}
        onToggle={toggle}
        isNew={isNew}
        shelfLife={shelfLife}
      >
        {renderer(
          pick("brand", "barcode").map((f) =>
            f.key === "brand"
              ? { ...f, placeholder: "items:home.brandPlaceholder" }
              : f,
          ),
        )}
        <OtherBarcodes
          product={product}
          formData={formData}
          fieldDefinitions={fieldDefinitions}
          onChange={onChange}
          readOnly={readOnly}
        />
        <div className="grid grid-cols-1 items-start gap-3.5 md:gap-5 md:grid-cols-2">
          {shown("sku") && (
            <Field name="sku">
              <HelpField
                label={t("home.ownSymbol")}
                help={t("home.helpSymbol")}
                htmlFor="sku"
              >
                <Input
                  id="sku"
                  value={text("sku")}
                  onChange={(e) => onChange("sku", e.target.value)}
                  error={errors.sku}
                />
              </HelpField>
            </Field>
          )}
          {!isNew && (
            <KeptNumbers
              unit={unit}
              text={text}
              onChange={onChange}
              errors={errors}
              shelfLife={shelfLife}
              days={days}
            />
          )}
        </div>
        {renderer(
          fieldDefinitions.filter(
            (f) =>
              !DRAWN_HERE.includes(f.key) &&
              ![
                "brand",
                "barcode",
                "category_id",
                "quantity",
                "unit",
                "purchase_price",
              ].includes(f.key),
          ),
        )}
        {renderer(
          pick("description").map((f) => ({
            ...f,
            label: "items:home.notes",
          })),
        )}
        {!isNew && (
          <section className="space-y-4 border-t border-border pt-4">
            <h3 className="text-sm font-medium text-on">
              {t("home.amountAndDate")}
            </h3>
            {storage}
            <div className="grid grid-cols-1 items-start gap-3.5 md:gap-5 md:grid-cols-2">
              {renderer(pick("quantity"), "md:!grid-cols-1")}
              {bestBefore}
              {renderer(pick("purchase_price"), "md:!grid-cols-1")}
            </div>
          </section>
        )}
        {moreExtra}
      </MoreDetails>
    </div>
  );
}
