import { Camera, ExternalLink, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import type { FieldDefinition, CategoryDTO } from "@/types";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { InlineQueryError } from "@/components/ui/QueryResult";
import UnifiedFieldRenderer from "../UnifiedFieldRenderer";
import type { TemplateUnitPrompt } from "@/modules/inventory/hooks/useItemForm";
import { LocationCombobox } from "@/module-sdk";
import ExistingProductSuggestions from "./ExistingProductSuggestions";
import { PurchasePriceNote } from "./PurchasePriceNote";

export interface CategoriesFailure {
  error: unknown;
  retry: () => void;
}

interface ProductFormContentProps {
  formData: Record<string, unknown>;
  onChange: (key: string, value: unknown, isMetadata?: boolean) => void;
  onFileSelect?: (fieldKey: string, file: File) => void;
  onImageSelect?: (file: File) => void | Promise<void>;
  errors: Record<string, string>;
  fieldDefinitions: FieldDefinition[];
  categories?: CategoryDTO[];
  /**
   * The category list never arrived. Which fields the form draws is read from
   * it, so the reader is told the form may be short of some.
   */
  categoriesFailure?: CategoriesFailure | null;
  onAddCategory?: () => void;
  imagePreview?: string | null;
  setImagePreview?: (url: string | null) => void;
  /**
   * The storage field's answer to "the picker has nothing to offer", rendered
   * under the control. Passed as an element (module boundaries: the spaces
   * module's StorageRequired is the caller's to import, not this form's).
   */
  storageGate?: ReactNode;
  /**
   * Opens the caller's "new location" sheet, with whatever the reader had
   * typed into the picker's search. Without it the picker opens the shared
   * sheet itself, as every destination place picker does.
   */
  onAddStorage?: (query: string) => void;
  /** The unit the matched product template keeps — the hint by the picker. */
  templateUnit?: TemplateUnitPrompt | null;
  /** The record holds stock, so its unit cannot be changed. */
  unitLocked?: boolean;
  /**
   * Offer the existing products whose name contains the typed one. Only a
   * form that creates a record asks: an open record is not a new product.
   */
  suggestExistingProducts?: boolean;
  /**
   * The reader may look but not change. The caller's fieldset disables the
   * inputs; the photo tile (a label that takes a file) and the "configure"
   * link (a way into a write screen) are drawn plain or left out here.
   */
  readOnly?: boolean;
}

/**
 * The photo tile: a label that takes a file where the reader may change the
 * product, a plain frame showing the picture where they may not.
 */
function PhotoTile({
  preview,
  readOnly,
  onPreview,
  onImageSelect,
}: {
  preview: string | null;
  readOnly: boolean;
  onPreview: (url: string | null) => void;
  onImageSelect?: (file: File) => void | Promise<void>;
}) {
  const { t } = useTranslation(["items", "common"]);
  const photo = preview ? (
    <img
      src={preview}
      // `contain` on a phone, where the box is a wide strip.
      className="w-full h-full object-contain sm:object-cover"
      alt={t("common:a11y.imagePreview")}
      loading="lazy"
    />
  ) : (
    <Camera size={22} className="text-on-muted" />
  );
  if (readOnly) {
    return (
      <div className="w-full h-16 sm:w-24 sm:h-24 rounded-xl border border-border bg-surface flex flex-col items-center justify-center overflow-hidden shrink-0">
        {photo}
      </div>
    );
  }
  return (
    <label className="w-full h-16 sm:w-24 sm:h-24 rounded-xl border border-dashed border-border bg-surface flex flex-col items-center justify-center cursor-pointer hover:bg-primary-50 hover:border-primary-300 transition-all overflow-hidden shrink-0">
      {photo}
      <input
        type="file"
        className="hidden"
        accept="image/*"
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Emptied so that picking this file again, after a refusal
          // say, is a change the browser reports.
          e.target.value = "";
          if (file) {
            // The local preview bridges the wait for an upload;
            // once the handler's promise settles it must not land
            // over whatever the handler put on show.
            let settled = false;
            const reader = new FileReader();
            reader.onloadend = () => {
              if (!settled) onPreview(reader.result as string);
            };
            reader.readAsDataURL(file);
            void onImageSelect?.(file)?.finally(() => {
              settled = true;
            });
          }
        }}
      />
    </label>
  );
}

/**
 * The category picker, as the form renders it when nothing else declares one.
 *
 * A category is a Core concept — the app has a screen for it, a filter on the
 * list and a bulk edit that changes it. Its visibility is decided once, in
 * `SYSTEM_FIELDS` (with the category's own `field_definitions` as override),
 * so the field this form draws is the same definition the submission payload
 * is built from, so the picker the form shows and the payload cannot disagree
 * about one choice.
 */
export default function ProductFormContent({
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
}: ProductFormContentProps) {
  const { t } = useTranslation(["items", "categories", "common"]);

  // The shortcut below the picker and the field itself have to agree on
  // whether anything is chosen.
  const storageValue = (formData.location_id as string) || "";
  const selectedStorageId = storageValue;

  // Define field groups for layout (Sync with ItemEditModal)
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

  // Flatten all handled keys
  const HANDLED_KEYS = [
    "name",
    "location_id",
    ...Object.values(FIELD_GROUPS).flat(),
  ];

  // SECTION 2: IDENTITY
  const identityFields = fieldDefinitions.filter((f) =>
    FIELD_GROUPS.identity.includes(f.key),
  );
  const hasVisibleIdentity = identityFields.some((f) => f.visible);

  // SECTION 1: LOCATION & INVENTORY
  const inventoryFields = fieldDefinitions.filter((f) =>
    FIELD_GROUPS.inventory.includes(f.key),
  );
  const hasVisibleInventory = inventoryFields.some((f) => f.visible);

  // SECTION 3: DATES & PRICES
  // The free-text notes close the section: its title promises the dates first.
  const dateFields = fieldDefinitions
    .filter((f) => FIELD_GROUPS.dates.includes(f.key))
    .sort(
      (a, b) =>
        Number(a.key === "description") - Number(b.key === "description"),
    );
  const hasVisibleDates = dateFields.some((f) => f.visible);

  // SECTION 4: CUSTOM / DYNAMIC FIELDS
  const customFields = fieldDefinitions.filter(
    (f) => !HANDLED_KEYS.includes(f.key),
  );
  const hasVisibleCustom = customFields.some((f) => f.visible);

  // SECTION 5: TRACEABILITY (SN / LOT)
  const traceabilityFields = fieldDefinitions.filter((f) =>
    FIELD_GROUPS.traceability.includes(f.key),
  );
  const hasVisibleTraceability = traceabilityFields.some((f) => f.visible);

  return (
    <div className="space-y-7">
      {/* Top Section - Image, Name & Storage (2 columns on desktop) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Left Column - Image & Name */}
        <div className="space-y-5">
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
                    // The button that was clicked leaves the page with the
                    // suggestions; without this focus falls to the body.
                    document.getElementById("name")?.focus();
                  }}
                />
              )}
            </div>
          </div>
        </div>

        {/* Right Column - Storage */}
        <div className="flex flex-col justify-start">
          <LocationCombobox
            id="storage-combobox"
            label={t("itemStorage")}
            required
            // A product is put down: it is offered what may hold stock, never
            // a place a module owns — and the place it already stands in,
            // whatever owns it, so opening a record does not blank the field.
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
            // A place that is not on the list is made here, not on the
            // Storages screen in another tab: the panel offers it for a
            // search that found nothing, and the button below at all times.
            // A destination the reader cannot find must always be creatable,
            // whether or not the caller handles the sheet itself.
            creatable={!readOnly}
            onCreateNew={onAddStorage}
            createLabel={onAddStorage ? t("addStorage") : undefined}
          />
          {errors.location_id && (
            <p className="text-xs text-red-600 mt-1.5 font-medium">
              {errors.location_id}
            </p>
          )}
          {/* An empty picker keeps its place in the form: the way forward sits
              under the field, not in a panel that replaces the page. */}
          {storageGate && <div className="mt-1.5">{storageGate}</div>}
          {!readOnly && storageValue && (
            <PurchasePriceNote locationId={storageValue} />
          )}
          {/* Below the control, not above it: a row of its own above the
              label started this column ~24px lower than the name field
              beside it, and the two never lined up. */}
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 mt-1.5">
            {/* The note above an empty picker carries its own create button. */}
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
              <a
                href={
                  selectedStorageId
                    ? // With a place chosen it opens that place's edit sheet.
                      // Without the parameter it would land on the location's
                      // product list and leave one more click to guess.
                      `/inventory/locations/${selectedStorageId}?configure=true`
                    : "/inventory/locations"
                }
                target="_blank"
                rel="noopener noreferrer"
                // The link-text token: `primary-500` measured 2.53:1 on white
                // at 12px, where AA asks 4.5:1 in both themes.
                className="flex min-h-6 items-center gap-1 text-xs text-on-primary hover:underline"
                title={
                  selectedStorageId
                    ? t("configureStorageTitle")
                    : t("manageStoragesTitle")
                }
              >
                <ExternalLink size={12} />
                {t("manageStorages")}
              </a>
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

      {/* SECTION 1: LOCATION & INVENTORY — first, so that the quantity is on
          screen beside the name and the place without scrolling. */}
      {hasVisibleInventory && (
        <div className="space-y-4">
          <h3 className="text-[10px] font-medium uppercase tracking-wider text-on-secondary">
            {t("locationSection", { defaultValue: "Location & stock" })}
          </h3>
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

      {/* SECTION 2: IDENTITY */}
      {hasVisibleIdentity && (
        <div className="space-y-4">
          <h3 className="text-[10px] font-medium uppercase tracking-wider text-on-secondary">
            {t("identificationSection", {
              defaultValue: "Product Identification",
            })}
          </h3>
          <UnifiedFieldRenderer
            fieldDefinitions={identityFields}
            formData={formData}
            onChange={onChange}
            errors={errors}
            categories={categories}
            className="grid-cols-1 lg:grid-cols-2"
            onAddCategory={onAddCategory}
          />
        </div>
      )}

      {/* SECTION 3: DATES & PRICES */}
      {hasVisibleDates && (
        <div className="space-y-4">
          <h3 className="text-[10px] font-medium uppercase tracking-wider text-on-secondary">
            {t("quantityAndDates", { defaultValue: "Dates & details" })}
          </h3>
          <UnifiedFieldRenderer
            fieldDefinitions={dateFields}
            formData={formData}
            onChange={onChange}
            errors={errors}
            className="grid-cols-1 lg:grid-cols-2"
          />
        </div>
      )}

      {/* SECTION 4: CUSTOM / DYNAMIC FIELDS */}
      {hasVisibleCustom && (
        <div className="space-y-4">
          <h3 className="text-[10px] font-medium uppercase tracking-wider text-on-secondary">
            {t("common:additionalInfo")}
          </h3>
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

      {/* SECTION 5: TRACEABILITY (SN / LOT) */}
      {hasVisibleTraceability && (
        <div className="space-y-4">
          <h3 className="text-[10px] font-medium uppercase tracking-wider text-on-secondary">
            {t("sections.traceability", { defaultValue: "Traceability" })}
          </h3>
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
