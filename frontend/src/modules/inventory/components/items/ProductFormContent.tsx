import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import type { FieldDefinition, CategoryDTO } from "@/types";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { InlineQueryError } from "@/components/ui/QueryResult";
import UnifiedFieldRenderer from "../UnifiedFieldRenderer";
import type { TemplateUnitPrompt } from "@/modules/inventory/hooks/useItemForm";
import { LocationCombobox, useIsHomeProfile } from "@/module-sdk";
import ExistingProductSuggestions from "./ExistingProductSuggestions";
import { PurchasePriceNote } from "./PurchasePriceNote";
import { ManageLocationsLink } from "./ManageLocationsLink";
import { PhotoTile } from "./PhotoTile";
import HomeProductForm from "./HomeProductForm";
import type { StoredShelfLife } from "./ShelfLifeSection";
import { OtherBarcodes } from "./OtherBarcodes";
import { PHONE_FORM_SECTION_TITLE } from "@/components/ui/fieldLabel";
import { cn } from "@/lib/utils";

export interface CategoriesFailure {
  error: unknown;
  retry: () => void;
}

export interface ProductFormContentProps {
  formData: Record<string, unknown>;
  onChange: (key: string, value: unknown, isMetadata?: boolean) => void;
  onFileSelect?: (fieldKey: string, file: File) => void;
  onImageSelect?: (file: File) => void | Promise<void>;
  errors: Record<string, string>;
  fieldDefinitions: FieldDefinition[];
  categories?: CategoryDTO[];
  /**
   * The category list never arrived; it decides which fields are drawn, so the reader
   * is told some may be missing.
   */
  categoriesFailure?: CategoriesFailure | null;
  onAddCategory?: () => void;
  imagePreview?: string | null;
  setImagePreview?: (url: string | null) => void;
  /**
   * The picker's "nothing to offer" answer, under the control. Passed as an element:
   * the spaces module's StorageRequired is the caller's import (module boundaries).
   */
  storageGate?: ReactNode;
  /**
   * Opens the caller's "new location" sheet with the typed search; without it the
   * picker opens the shared sheet.
   */
  onAddStorage?: (query: string) => void;
  /** The unit the matched product template keeps — the hint by the picker. */
  templateUnit?: TemplateUnitPrompt | null;
  /** The record holds stock, so its unit cannot be changed. */
  unitLocked?: boolean;
  /**
   * Suggest existing products whose name contains the typed one; only for a new record.
   */
  suggestExistingProducts?: boolean;
  /**
   * Look but not change: the caller's fieldset disables inputs; the photo tile (a file
   * label) and the "configure" link are drawn plain or left out here.
   */
  readOnly?: boolean;
  /** An existing product's own facts are edited; `shared` marks one from the
   * shared catalogue, `stored` is what it keeps. */
  product?: { shared: boolean; stored?: StoredShelfLife };
  /** What a module adds, under the home form's "More details". */
  moreExtra?: ReactNode;
  /** The home form starts with "More details" open. */
  openMore?: boolean;
}

/**
 * The category's visibility is decided once, in `SYSTEM_FIELDS` (overridable by
 * `field_definitions`), so the form's picker and the submission payload cannot
 * disagree.
 */
export default function ProductFormContent(props: ProductFormContentProps) {
  return useIsHomeProfile() ? (
    <HomeProductForm {...props} />
  ) : (
    <FullProductForm {...props} />
  );
}

function FullProductForm({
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
  templateUnit = null,
  unitLocked,
  suggestExistingProducts = false,
  readOnly = false,
  product,
}: ProductFormContentProps) {
  const { t } = useTranslation(["items", "categories", "common"]);

  const storageValue = (formData.location_id as string) || "";

  // Field groups for layout, in sync with ItemEditModal.
  const FIELD_GROUPS = {
    identity: ["brand", "category_id", "barcode", "sku"],
    inventory: ["shelf_location", "quantity", "unit", "weight"],
    dates: [
      "expiry_date",
      "lot_name",
      "freeze_date",
      "purchase_price",
      "description",
    ],
    traceability: ["serial_number"],
  };

  const HANDLED_KEYS = [
    "name",
    "location_id",
    ...Object.values(FIELD_GROUPS).flat(),
  ];

  const identityFields = fieldDefinitions.filter((f) =>
    FIELD_GROUPS.identity.includes(f.key),
  );
  const hasVisibleIdentity = identityFields.some((f) => f.visible);

  const inventoryFields = fieldDefinitions.filter((f) =>
    FIELD_GROUPS.inventory.includes(f.key),
  );
  const hasVisibleInventory = inventoryFields.some((f) => f.visible);

  // Free-text notes close the section: its title promises dates first.
  const dateFields = fieldDefinitions
    .filter((f) => FIELD_GROUPS.dates.includes(f.key))
    .sort(
      (a, b) =>
        Number(a.key === "description") - Number(b.key === "description"),
    );
  const hasVisibleDates = dateFields.some((f) => f.visible);

  const customFields = fieldDefinitions.filter(
    (f) => !HANDLED_KEYS.includes(f.key),
  );
  const hasVisibleCustom = customFields.some((f) => f.visible);

  const traceabilityFields = fieldDefinitions.filter((f) =>
    FIELD_GROUPS.traceability.includes(f.key),
  );
  const hasVisibleTraceability = traceabilityFields.some((f) => f.visible);

  return (
    <div className="space-y-7">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 md:gap-5">
        <div className="space-y-3.5 md:space-y-5">
          <div className="flex flex-col sm:flex-row gap-4 sm:items-start">
            {setImagePreview && (
              <PhotoTile
                preview={imagePreview ?? null}
                readOnly={readOnly}
                onPreview={setImagePreview}
                onImageSelect={onImageSelect}
              />
            )}
            <div className="sm:flex-1">
              <Input
                id="name"
                label={t("itemName")}
                type="text"
                required
                value={formData.name as string}
                onChange={(e) => onChange("name", e.target.value)}
                placeholder={t("itemNamePlaceholder", {
                  defaultValue: "e.g. Multimeter DT-9205A",
                })}
                error={errors.name}
              />
              {suggestExistingProducts && (
                <ExistingProductSuggestions
                  name={(formData.name as string) ?? ""}
                  onPick={(picked) => {
                    onChange("name", picked);
                    // The clicked button leaves with the suggestions; without this
                    // focus falls to the body.
                    document.getElementById("name")?.focus();
                  }}
                />
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-col justify-start">
          <LocationCombobox
            id="storage-combobox"
            label={t("itemStorage")}
            required
            // Offer what may hold stock, never a module's place, plus the current place
            // so opening a record does not blank the field.
            scope={{ purpose: "stock" }}
            value={storageValue}
            onChange={(id) => onChange("location_id", id)}
            placeholder={t("selectStorage", {
              defaultValue: "Select storage",
            })}
            searchPlaceholder={t("common:search", {
              defaultValue: "Search...",
            })}
            emptyMessage={t("common:noResults")}
            title={t("itemStorage", { defaultValue: "Storage location" })}
            // A missing destination must always be creatable here (on an empty search
            // and by the button below), whether or not the caller handles the sheet.
            creatable={!readOnly}
            onCreateNew={onAddStorage}
            createLabel={onAddStorage ? t("addStorage") : undefined}
          />
          {errors.location_id && (
            <p className="text-xs text-red-600 mt-1.5 font-medium">
              {errors.location_id}
            </p>
          )}
          {/* An empty picker stays in the form, with the way forward under it rather
              than replacing the page. */}
          {storageGate && <div className="mt-1.5">{storageGate}</div>}
          {!readOnly && storageValue && (
            <PurchasePriceNote locationId={storageValue} />
          )}
          {/* Below the control: a row above the label would push this column ~24px
              below the name field. */}
          <div className="mt-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 md:mt-1.5">
            {onAddStorage && !storageGate && (
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={() => onAddStorage("")}
                leftIcon={<Plus size={14} />}
                className="mr-auto whitespace-nowrap px-0 gap-1 text-on-primary"
              >
                {t("addStorage")}
              </Button>
            )}
            {!readOnly && (
              <ManageLocationsLink locationId={storageValue || undefined} />
            )}
          </div>
        </div>
      </div>

      {categoriesFailure && (
        <InlineQueryError
          error={categoriesFailure.error}
          onRetry={categoriesFailure.retry}
          message={t("categoriesUnavailable")}
        />
      )}

      {/* Inventory comes first, so quantity shows with name and place without
          scrolling. */}
      {hasVisibleInventory && (
        <div className="space-y-4">
          <h2
            className={cn(
              "text-[10px] font-medium uppercase tracking-wider text-on-secondary",
              PHONE_FORM_SECTION_TITLE,
            )}
          >
            {t("locationSection", { defaultValue: "Location & stock" })}
          </h2>
          <UnifiedFieldRenderer
            fieldDefinitions={inventoryFields}
            formData={formData}
            onChange={onChange}
            errors={errors}
            className="grid-cols-1 lg:grid-cols-2"
            templateUnit={templateUnit}
            unitLocked={unitLocked}
          />
        </div>
      )}

      {hasVisibleIdentity && (
        <div className="space-y-4">
          <h2
            className={cn(
              "text-[10px] font-medium uppercase tracking-wider text-on-secondary",
              PHONE_FORM_SECTION_TITLE,
            )}
          >
            {t("identificationSection", {
              defaultValue: "Product Identification",
            })}
          </h2>
          <UnifiedFieldRenderer
            fieldDefinitions={identityFields}
            formData={formData}
            onChange={onChange}
            errors={errors}
            categories={categories}
            className="grid-cols-1 lg:grid-cols-2"
            onAddCategory={onAddCategory}
          />
          <OtherBarcodes
            product={product}
            formData={formData}
            fieldDefinitions={fieldDefinitions}
            onChange={onChange}
            readOnly={readOnly}
          />
        </div>
      )}

      {hasVisibleDates && (
        <div className="space-y-4">
          <h2
            className={cn(
              "text-[10px] font-medium uppercase tracking-wider text-on-secondary",
              PHONE_FORM_SECTION_TITLE,
            )}
          >
            {t("quantityAndDates", { defaultValue: "Dates & details" })}
          </h2>
          <UnifiedFieldRenderer
            newProduct={product === undefined}
            fieldDefinitions={dateFields}
            formData={formData}
            onChange={onChange}
            errors={errors}
            className="grid-cols-1 lg:grid-cols-2"
          />
        </div>
      )}

      {hasVisibleCustom && (
        <div className="space-y-4">
          <h2
            className={cn(
              "text-[10px] font-medium uppercase tracking-wider text-on-secondary",
              PHONE_FORM_SECTION_TITLE,
            )}
          >
            {t("common:additionalInfo")}
          </h2>
          <UnifiedFieldRenderer
            fieldDefinitions={customFields}
            formData={formData}
            onChange={onChange}
            onFileSelect={onFileSelect}
            errors={errors}
            className="grid-cols-1 lg:grid-cols-2"
          />
        </div>
      )}

      {hasVisibleTraceability && (
        <div className="space-y-4">
          <h2
            className={cn(
              "text-[10px] font-medium uppercase tracking-wider text-on-secondary",
              PHONE_FORM_SECTION_TITLE,
            )}
          >
            {t("sections.traceability", { defaultValue: "Traceability" })}
          </h2>
          <UnifiedFieldRenderer
            fieldDefinitions={traceabilityFields}
            formData={formData}
            onChange={onChange}
            errors={errors}
            className="grid-cols-1 lg:grid-cols-2"
          />
        </div>
      )}
    </div>
  );
}
