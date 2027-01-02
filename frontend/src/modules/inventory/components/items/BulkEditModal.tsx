import {
  formatNumberLocale,
  typedNumber,
  typedNumberError,
} from "@/utils/formatters";
import { useRef, useState } from "react";
import { AlertTriangle, X, Loader2, Save } from "lucide-react";
import { useTranslation } from "react-i18next";
import { extractApiError } from "@/lib/errors";
import type { ItemUpdate } from "@/types";
import { toast } from "sonner";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { useShowInventoryValue } from "@/modules/shared/hooks/useShowInventoryValue";
import { useScopedCategories } from "@/modules/shared/hooks/useCategories";
import { categoryLabel } from "@/lib/i18nHelpers";
import { useBulkUpdateItems } from "@/modules/inventory/hooks/useItemMutations";
import { locationTracksPrice } from "@/modules/inventory/hooks/computeFieldDefinitions";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { DateInput } from "@/components/ui/DateInput";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { LocationCombobox, useLocationsById } from "@/module-sdk";
import { useCanReadLocations } from "@/hooks/useCanWrite";
import { Checkbox } from "@/components/ui/Checkbox";
import { Sheet, SheetActions, SheetFooter } from "@/components/ui/Sheet";

type BulkFormData = Omit<ItemUpdate, "purchase_price"> & {
  location_id?: string;
  purchase_price?: number | string | null;
};

interface Props {
  itemIds: string[];
  /** The places the selected records stand in — the price row follows the
   *  fields those places track. */
  locationIds: string[];
  onClose: () => void;
  onSuccess: () => void;
}

/**
 * The warning that a mistake reaches N records. The glyph is an icon, not in the
 * string, where an emoji cannot be read aloud.
 */
function BulkEditWarning({ count }: { count: number }) {
  const { t } = useTranslation("items");
  return (
    <div className="p-4 bg-amber-50 rounded-2xl border border-amber-100 text-amber-800 text-sm leading-relaxed">
      <p className="flex items-start gap-2">
        <AlertTriangle
          size={16}
          aria-hidden="true"
          className="shrink-0 mt-0.5 text-amber-700"
        />
        <span>
          <strong className="font-semibold text-amber-900">
            {t("bulkEdit.warning")}
          </strong>{" "}
          {t("bulkEdit.warningText", { count })}
        </span>
      </p>
    </div>
  );
}

/**
 * Offered where any selected record's place (or a level above) tracks Price, even with
 * "Show inventory value" off, which hides only aggregated value.
 */
function BulkPriceField({
  show,
  enabled,
  onToggle,
  value,
  onChange,
  missing,
}: {
  show: boolean;
  enabled: boolean;
  onToggle: () => void;
  value: BulkFormData["purchase_price"];
  onChange: (value: string) => void;
  missing?: string;
}) {
  const { t } = useTranslation("items");
  const currency = useOrganizationCurrency();
  if (!show) return null;
  return (
    <div className="space-y-2">
      <Checkbox
        checked={enabled}
        onChange={onToggle}
        className="w-5 h-5 rounded-lg border border-border text-primary-600 focus:ring-ring transition-all"
        label={
          <span
            className={`font-medium text-xs uppercase max-md:normal-case max-md:tracking-normal tracking-[0.1em] ${enabled ? "text-on" : "text-on-muted"}`}
          >
            {t("bulkEdit.price")} ({currency})
          </span>
        }
      />
      {enabled && (
        <Input
          type="text"
          inputMode="decimal"
          aria-label={t("bulkEdit.price")}
          description={t("bulkEdit.priceValueHint")}
          value={value === undefined ? "" : (value ?? "")}
          error={missing ?? typedNumberError(String(value ?? ""))}
          onChange={(e) => onChange(e.target.value)}
          placeholder={formatNumberLocale(0, 2)}
        />
      )}
    </div>
  );
}

/**
 * Whether a field is ticked and none holds the save: a price that cannot be read
 * holds all of it, not only itself.
 */
function canApply(
  enabled: Record<string, boolean>,
  price: BulkFormData["purchase_price"],
) {
  const refused =
    enabled.purchase_price && Boolean(typedNumberError(String(price ?? "")));
  return !refused && Object.values(enabled).some(Boolean);
}

/**
 * A blank ticked field is named on Apply, and nothing is written without it.
 */
function useBlankFields(enabled: Record<string, boolean>, data: BulkFormData) {
  const { t } = useTranslation("items");
  const formRef = useRef<HTMLFormElement>(null);
  const [asked, setAsked] = useState<string[]>([]);
  const blank = Object.keys(enabled).filter(
    (key) =>
      enabled[key] && !String(data[key as keyof BulkFormData] ?? "").trim(),
  );
  return {
    formRef,
    errorOf: (field: string) =>
      asked.includes(field) && blank.includes(field)
        ? t("bulkEdit.missingValue")
        : undefined,
    /** A field ticked anew has not been asked for yet. */
    forget: (field: string) =>
      setAsked((prev) => prev.filter((name) => name !== field)),
    /** Whether the save stops here, with the first blank field in focus. */
    stops: () => {
      if (blank.length === 0) return false;
      setAsked(blank);
      // It may be scrolled out of sight.
      requestAnimationFrame(() =>
        formRef.current
          ?.querySelector<HTMLElement>('[aria-invalid="true"]')
          ?.focus(),
      );
      return true;
    },
  };
}

export default function BulkEditModal({
  itemIds,
  locationIds,
  onClose,
  onSuccess,
}: Props) {
  const { t } = useTranslation(["items", "common", "categories"]);
  const canReadLocations = useCanReadLocations();
  const showInventoryValue = useShowInventoryValue();
  const { byId: selectedPlaces } = useLocationsById(locationIds);
  const showPrice =
    showInventoryValue ||
    locationIds.some((id) => locationTracksPrice(selectedPlaces.get(id)));

  // Fields to be updated.
  const [enabledFields, setEnabledFields] = useState<Record<string, boolean>>({
    location_id: false,
    category_id: false,
    purchase_price: false,
    brand: false,
    unit: false,
    expiry_date: false,
  });

  const [formData, setFormData] = useState<BulkFormData>({
    location_id: "",
    category_id: "",
    purchase_price: undefined,
    brand: "",
    expiry_date: "",
    unit_confirmed_over_template: false,
  });

  // A bulk move offers only what may hold stock, never a module's place (equipment
  // moves its own). Categories keep the list's scope, or records would move where the
  // reader cannot see.
  const { scoped: categories } = useScopedCategories();
  const bulkMutation = useBulkUpdateItems();

  /**
   * The warning for a picked category a module owns. Resolved here to avoid a t()
   * nested in another's options.
   */
  const pickedModuleWarning = (() => {
    const picked = categories?.find(
      (c) => c.id === (formData.category_id || ""),
    );
    if (!picked?.is_module_owned) return null;
    const owner = picked.module_name ?? picked.context_tag ?? "";
    return {
      categoryName: categoryLabel(t, picked.code, picked.name),
      moduleName: owner
        ? t(`modules.${owner}.name`, { ns: "modules", defaultValue: owner })
        : owner,
    };
  })();

  const applicable = canApply(enabledFields, formData.purchase_price);
  const blanks = useBlankFields(enabledFields, formData);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!applicable) return;
    if (blanks.stops()) return;

    const updateData: Record<string, unknown> = {};
    Object.keys(enabledFields).forEach((key) => {
      if (!enabledFields[key]) return;
      const val = formData[key as keyof BulkFormData];
      updateData[key] =
        key === "purchase_price" ? typedNumber(String(val)) : val;
    });

    bulkMutation.mutate(
      {
        item_ids: itemIds,
        // The contract requires the flag; a bulk edit changes no unit.
        update_data: {
          ...updateData,
          unit_confirmed_over_template: false,
        } as ItemUpdate,
      },
      {
        onSuccess: (data) => {
          toast.success(
            t("bulkEdit.successUpdated", {
              count: (data as { updated: number }).updated,
            }),
          );
          onSuccess();
        },
        onError: (error: unknown) => {
          toast.error(extractApiError(error, t("bulkEdit.errorUpdate")));
        },
      },
    );
  };

  const toggleField = (field: string) => {
    setEnabledFields((prev) => ({ ...prev, [field]: !prev[field] }));
    blanks.forget(field);
  };

  return (
    <Sheet
      open
      onClose={onClose}
      zIndex="modal-nested"
      aria-label={t("bulkEdit.title", { count: itemIds.length })}
    >
      <div className="p-5 border-b flex items-center justify-between">
        <div>
          <h3 className="text-base md:text-xl font-semibold text-on">
            {t("bulkEdit.title", { count: itemIds.length })}
          </h3>
          <p className="text-sm text-on-secondary">{t("bulkEdit.subtitle")}</p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={t("common:a11y.close")}
        >
          <X size={24} />
        </Button>
      </div>

      <form
        ref={blanks.formRef}
        onSubmit={handleSubmit}
        className="p-5 overflow-y-auto space-y-4 md:space-y-6 custom-scrollbar"
      >
        {canReadLocations && (
          <div className="space-y-2">
            <Checkbox
              checked={enabledFields.location_id}
              onChange={() => toggleField("location_id")}
              className="w-5 h-5 rounded-lg border border-border text-primary-600 focus:ring-ring transition-all"
              label={
                <span
                  className={`font-medium text-xs uppercase max-md:normal-case max-md:tracking-normal tracking-[0.1em] ${enabledFields.location_id ? "text-on" : "text-on-muted"}`}
                >
                  {t("bulkEdit.location")}
                </span>
              }
            />
            {enabledFields.location_id && (
              <LocationCombobox
                aria-label={t("bulkEdit.location")}
                title={t("bulkEdit.location")}
                scope={{ purpose: "stock" }}
                creatable
                value={formData.location_id || ""}
                onChange={(id) => setFormData({ ...formData, location_id: id })}
                error={blanks.errorOf("location_id")}
                placeholder={t("bulkEdit.selectLocation")}
                searchPlaceholder={t("common:actions.search")}
                emptyMessage={t("common:noResults")}
              />
            )}
          </div>
        )}

        <div className="space-y-2">
          <Checkbox
            checked={enabledFields.category_id}
            onChange={() => toggleField("category_id")}
            className="w-5 h-5 rounded-lg border border-border text-primary-600 focus:ring-ring transition-all"
            label={
              <span
                className={`font-medium text-xs uppercase max-md:normal-case max-md:tracking-normal tracking-[0.1em] ${enabledFields.category_id ? "text-on" : "text-on-muted"}`}
              >
                {t("bulkEdit.category")}
              </span>
            }
          />
          {enabledFields.category_id && (
            <NativeSelect
              aria-label={t("bulkEdit.category")}
              value={formData.category_id || ""}
              error={blanks.errorOf("category_id")}
              onChange={(e) =>
                setFormData({ ...formData, category_id: e.target.value })
              }
            >
              <option value="">{t("bulkEdit.selectCategory")}</option>
              {categories?.map((c) => (
                <option key={c.id} value={c.id}>
                  {categoryLabel(t, c.code, c.name)}
                </option>
              ))}
            </NativeSelect>
          )}
          {enabledFields.category_id && pickedModuleWarning && (
            <p
              className="rounded-lg bg-amber-50 p-2.5 text-xs leading-relaxed text-on-warning"
              data-testid="category-module-warning"
            >
              {t("items:categoryModuleWarning", {
                category: pickedModuleWarning.categoryName,
                module: pickedModuleWarning.moduleName,
              })}
            </p>
          )}
        </div>

        <BulkPriceField
          show={showPrice}
          enabled={enabledFields.purchase_price}
          onToggle={() => toggleField("purchase_price")}
          value={formData.purchase_price}
          missing={blanks.errorOf("purchase_price")}
          onChange={(value) =>
            setFormData({ ...formData, purchase_price: value })
          }
        />

        <div className="space-y-2">
          <Checkbox
            checked={enabledFields.brand}
            onChange={() => toggleField("brand")}
            className="w-5 h-5 rounded-lg border border-border text-primary-600 focus:ring-ring transition-all"
            label={
              <span
                className={`font-medium text-xs uppercase max-md:normal-case max-md:tracking-normal tracking-[0.1em] ${enabledFields.brand ? "text-on" : "text-on-muted"}`}
              >
                {t("bulkEdit.brand")}
              </span>
            }
          />
          {enabledFields.brand && (
            <Input
              type="text"
              aria-label={t("bulkEdit.brand")}
              value={formData.brand || ""}
              error={blanks.errorOf("brand")}
              onChange={(e) =>
                setFormData({ ...formData, brand: e.target.value })
              }
              placeholder={t("bulkEdit.brandPlaceholder")}
            />
          )}
        </div>

        <div className="space-y-2">
          <Checkbox
            checked={enabledFields.expiry_date}
            onChange={() => toggleField("expiry_date")}
            className="w-5 h-5 rounded-lg border border-border text-primary-600 focus:ring-ring transition-all"
            label={
              <span
                className={`font-medium text-xs uppercase max-md:normal-case max-md:tracking-normal tracking-[0.1em] ${enabledFields.expiry_date ? "text-on" : "text-on-muted"}`}
              >
                {t("bulkEdit.expiryDate")}
              </span>
            }
          />
          {enabledFields.expiry_date && (
            <DateInput
              aria-label={t("bulkEdit.expiryDate")}
              value={formData.expiry_date || ""}
              error={blanks.errorOf("expiry_date")}
              onChange={(value) =>
                setFormData({ ...formData, expiry_date: value })
              }
              presets={["plus1Week", "plus1Month", "plus6Months"]}
            />
          )}
        </div>

        <BulkEditWarning count={itemIds.length} />
      </form>

      <SheetFooter>
        <SheetActions>
          <Button variant="outline" onClick={onClose}>
            {t("bulkEdit.cancel")}
          </Button>
          {/* Waits for a ticked field; one ticked and left empty is named on
              press. */}
          <Button
            saves
            onClick={handleSubmit}
            disabled={bulkMutation.isPending || !applicable}
          >
            {bulkMutation.isPending ? (
              <Loader2 size={20} className="animate-spin" />
            ) : (
              <Save size={20} />
            )}
            {t("bulkEdit.apply")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
