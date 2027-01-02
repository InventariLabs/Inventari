import {
  useState,
  useCallback,
  useMemo,
  useEffect,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import {
  CategoryDTO,
  FieldDefinition,
  ItemCreate,
  productCode,
  type Uom,
} from "@/types";
import { useTranslation } from "react-i18next";
import { formatDecimalQty } from "@/utils/formatters";
import { toast } from "sonner";
import { useFormMemoryStore } from "@/store/formMemoryStore";
import { computeFieldDefinitions } from "./computeFieldDefinitions";
import { buildSubmissionPayload } from "./buildSubmissionPayload";
import {
  apiFieldNames,
  fieldRuleErrors,
  settleUnitOnPayload,
  typedValueError,
} from "./submitUnit";
import { focusFirstInvalidField } from "../utils/focusFirstInvalidField";
import { convertQuantity, templateWeight } from "./unitQuantity";
import {
  useUoms,
  findUom,
  getUomCategoryName,
} from "@/modules/shared/hooks/useUoms";
import { useModuleValidation } from "@/hooks/useModuleValidation";
import { changedSince } from "@/modules/shared/hooks/useRecordFields";
import { useFieldDefinitions, useProfileContext } from "./useFieldDefinitions";
import {
  askableOnForm,
  useSaveAfterUnitAnswer,
  useUnitChoice,
  type PendingUnitChoice,
} from "./useUnitChoice";
import {
  formatQuantityLocalized,
  makeTDynamic,
  unitLabel,
} from "@/lib/i18nHelpers";
import { getLabel } from "@/modules/inventory/components/FieldRenderers/helpers";
import type { CoreFormName } from "@/lib/moduleRegistry/moduleInterfaces";
import type { StorageLocationSummary } from "@/types";
import {
  useIsWarehouseWorkspace,
  useLocationsById,
  useIsHomeProfile,
} from "@/module-sdk";
import type { LocationScope } from "@/module-sdk";
import { useStorageOffer } from "./useStorageOffer";
import { frozenExpiry, useProposedExpiry } from "./useProposedExpiry";
import { pricePerUnit } from "../lib/packs";
import { withBatchFields, type ScannedBatch } from "../lib/scannedBatch";
export interface ItemFormData {
  // Index signature: uom is a nested object and consumers assign ItemFormData to
  // Record<string, unknown>.
  [key: string]: unknown;
  name: string;
  location_id: string;
  quantity: string;
  /**
   * The only carrier of the unit: branch on a unit by asking the UoM catalogue about
   * this id, never a unit symbol.
   */
  uom_id?: string;
  /**
   * Weight of one unit and its unit. Both belong to the product template, not to this
   * line (ADR-015).
   */
  weight_uom_id?: string;
  uom?: {
    id: string;
    name: string;
    symbol: string;
    category_name: string;
  } | null;
  metadata: Record<string, unknown>;
  brand: string;
  description: string;
  expiry_date: string;
  freeze_date: string;
  purchase_price: string;
  /**
   * The currency of the stored price. Not an input: the price is typed in the
   * organization's currency, and the server moves the record there when the number
   * changes.
   */
  currency?: string;
  shelf_location: string;
  category_id: string;
  weight: string;
  barcode: string;
  /** The product's SKU — the template's, like the threshold. */
  sku: string;
  serial_number: string;
  min_quantity: string;
  /**
   * Order the stock leaves in; the template's, like the threshold. Empty reads as FIFO.
   */
  removal_strategy?: string;
  /**
   * Days the product keeps sealed, opened and frozen; the template's, like the
   * threshold. Empty names no number.
   */
  shelf_life_days?: string;
  opened_shelf_life_days?: string;
  frozen_shelf_life_days?: string;
  /** The further barcodes the product scans by — the template's. Unset on a
   * form that creates a product, which has none yet. */
  extra_barcodes?: string[];
  image_url?: string;
}

/** What the form edits on the product, from its template: removal strategy (empty
 * reads as FIFO), shelf-life numbers (empty when none) and further barcodes. */
function templateFacts(data: UseItemFormProps["initialData"]) {
  const template = data?.template;
  const days = (value: number | null | undefined) =>
    value == null ? "" : String(value);
  return {
    removal_strategy: template?.removal_strategy ?? "",
    shelf_life_days: days(template?.shelf_life_days),
    opened_shelf_life_days: days(template?.opened_shelf_life_days),
    frozen_shelf_life_days: days(template?.frozen_shelf_life_days),
    extra_barcodes: template?.extra_barcodes,
  };
}

function templateSku(data: UseItemFormProps["initialData"]): string {
  return data?.template?.sku ?? "";
}

/**
 * The matched product template's unit. The form carries it so the hint can sit beside
 * the picker, and a save can tell a deliberate choice from the template's own unit.
 */
export type { PendingUnitChoice, TemplateUnitPrompt } from "./useUnitChoice";

interface UseItemFormProps {
  initialData?: Partial<ItemFormData> & {
    template?: {
      barcode?: string | null;
      sku?: string | null;
      min_quantity?: string;
      weight_value?: number | null;
      weight_uom_id?: string | null;
      removal_strategy?: string | null;
      shelf_life_days?: number | null;
      opened_shelf_life_days?: number | null;
      frozen_shelf_life_days?: number | null;
      extra_barcodes?: string[];
    };
  };
  // The endpoints answer CategoryDTO; computeFieldDefinitions narrows its field
  // definitions.
  categories?: CategoryDTO[];
  /**
   * The location field's scope. With it, the form refuses to save into a place the
   * field cannot show (a remembered id since deleted or filtered out) and fills in the
   * only place there is. The edit form leaves it out: an existing product's location
   * must stay saveable even if not offered today.
   */
  storageScope?: LocationScope;
  /** A place the form arrived holding; offered whatever the scope says. */
  keepStorageId?: string | null;
  /** What the scanned code says of the pack; its fields are always drawn. */
  scanned?: ScannedBatch;
  onSubmit: (data: Partial<ItemCreate>) => void;
  /**
   * Core form, so enabled modules can add validation rules (`useModuleValidation`).
   * Defaults to creation.
   */
  form?: CoreFormName;
}

/**
 * Warns when the picked category hides system fields that carry a value: the payload
 * builder drops them with what was typed, so say so before any save.
 */
function warnIfCategoryHidesFilledFields(
  currentDefinitions: FieldDefinition[],
  nextCategory: CategoryDTO | undefined,
  selectedStorage: StorageLocationSummary | undefined,
  uomCategoryName: string | null,
  formData: Record<string, unknown>,
  t: (key: string, opts?: Record<string, unknown>) => string,
  resolveLabel: (field: FieldDefinition) => string,
  scanned: ScannedBatch | undefined,
  profileContext: string | undefined,
): void {
  if (!nextCategory) return;
  const nextVisible = new Set(
    withBatchFields(
      computeFieldDefinitions({
        selectedCategory: nextCategory,
        selectedStorage,
        uomCategoryName,
        profileContext,
      }),
      scanned,
    )
      .filter((f) => f.visible)
      .map((f) => f.key),
  );
  const labels = currentDefinitions
    .filter(
      (f) =>
        f.visible &&
        f.is_custom === false &&
        !nextVisible.has(f.key) &&
        formData[f.key] !== undefined &&
        formData[f.key] !== null &&
        formData[f.key] !== "",
    )
    .map(resolveLabel);
  if (labels.length > 0) {
    toast.warning(
      t("items:messages.fieldsHiddenByCategory", { fields: labels.join(", ") }),
    );
  }
}

/** What a unit change did to the typed quantity. */
interface Restatement {
  before: string;
  after: string;
  from: Uom | null;
  to: Uom | null;
}

/**
 * A unit change restates the typed quantity, or clears it where the new unit measures
 * something else; either must be announced.
 */
function announceRestatedQuantity(
  { before, after, from, to }: Restatement,
  t: (key: string, opts?: Record<string, unknown>) => string,
): void {
  if (!before || before === after) return;
  if (!after) {
    toast.info(t("items:messages.quantityClearedOnUnitChange"));
    return;
  }
  toast.info(
    t("items:messages.quantityConverted", {
      from: formatQuantityLocalized(t, before, from?.symbol),
      to: formatQuantityLocalized(t, after, to?.symbol),
    }),
    // One sentence at a time: taking a unit back restates it again.
    { id: "quantity-converted" },
  );
}

/**
 * A stored decimal for the form's input: the API pads to the column's scale ("20.000"),
 * which is stripped without changing the value. Quantity keeps four places, price six,
 * as their columns do.
 */
function editableDecimal(
  value: unknown,
  whenMissing = "",
  maxDecimals = 4,
): string {
  return value == null
    ? whenMissing
    : formatDecimalQty(value as string | number, maxDecimals);
}

/** A stored price for the form's input, to the six places its column keeps. */
function editablePrice(value: unknown): string {
  return editableDecimal(value, "", 6);
}

/**
 * The untouched form's values, in order of precedence: the record it was opened on, the
 * two fields batch mode remembers (`formMemoryStore`), else empty.
 */
function initialFormState(
  initialData: UseItemFormProps["initialData"],
  lastItem: Partial<ItemCreate> | null,
  defaultQuantity: string,
): ItemFormData {
  if (
    initialData &&
    Object.keys(initialData).length > 0 &&
    (initialData.name || initialData.barcode)
  ) {
    return {
      name: "",
      location_id: "",
      ...initialData,
      quantity: editableDecimal(initialData.quantity, defaultQuantity),
      metadata: initialData?.metadata || {},
      brand: initialData?.brand || "",
      description: initialData?.description || "",
      expiry_date: initialData?.expiry_date || "",
      freeze_date: initialData?.freeze_date || "",
      // A price of 0 is a price: only a missing one opens blank, so a free
      // item keeps its price through the form.
      purchase_price: editablePrice(initialData?.purchase_price),
      shelf_location: initialData?.shelf_location || "",
      category_id: initialData?.category_id || "",
      weight: templateWeight(initialData).weight ?? "",
      weight_uom_id: templateWeight(initialData).weight_uom_id,
      barcode: productCode(initialData) ?? "",
      sku: templateSku(initialData),
      serial_number: initialData?.serial_number || "",
      min_quantity:
        initialData?.min_quantity ?? initialData?.template?.min_quantity ?? "",
      ...templateFacts(initialData),
    };
  }

  // Else batch-mode memory. Only two fields carry over, where the goods go and what
  // they are; see `formMemoryStore`.
  if (lastItem) {
    return {
      name: "",
      location_id: lastItem.location_id || "",
      category_id: lastItem.category_id || "",
      quantity: defaultQuantity,
      metadata: {},
      brand: "",
      description: "",
      expiry_date: "",
      freeze_date: "",
      purchase_price: "",
      shelf_location: "",
      weight: "",
      barcode: "",
      sku: "",
      serial_number: "",
      min_quantity: "",
    };
  }

  return {
    name: "",
    location_id: "",
    quantity: defaultQuantity,
    metadata: {},
    brand: "",
    description: "",
    expiry_date: "",
    freeze_date: "",
    purchase_price: "",
    shelf_location: "",
    category_id: "",
    weight: "",
    barcode: "",
    sku: "",
    serial_number: "",
    min_quantity: "",
  };
}

/**
 * Puts the only place the picker offers into the field: one choice is no decision.
 *
 * One chance only, decided by the endpoint's first answer, so a field the reader
 * cleared is not refilled. Exception: a remembered pick the picker never offered
 * (cleared by `useMissingPicks`) leaves the chance unspent until the field is empty or
 * holds what is offered. The default also goes into `pristineRef`, so the leave guard
 * does not count it as an unsaved change.
 */
function useSoleStorageSeed({
  soleId,
  chosenOffered,
  storageLocationId,
  setFormData,
  pristineRef,
}: {
  soleId: string | null | undefined;
  chosenOffered: boolean | undefined;
  storageLocationId: string;
  setFormData: Dispatch<SetStateAction<ItemFormData>>;
  pristineRef: MutableRefObject<ItemFormData>;
}): void {
  const decided = useRef(false);
  useEffect(() => {
    if (soleId === undefined || decided.current) return;
    // A value is being checked: wait for the answer.
    if (storageLocationId !== "" && chosenOffered === undefined) return;
    if (soleId === null || chosenOffered === true) {
      decided.current = true;
      return;
    }
    // A remembered id the picker cannot offer is being cleared rather than
    // kept; wait for the field to be empty, then give it the one place.
    if (storageLocationId) return;
    decided.current = true;
    const seeded = { ...pristineRef.current, location_id: soleId };
    pristineRef.current = seeded;
    setFormData((prev) => ({ ...prev, location_id: soleId }));
  }, [soleId, chosenOffered, storageLocationId, setFormData, pristineRef]);
}

/**
 * Lays a refetched record over the open form: untouched fields follow the record,
 * changed ones stay.
 */
function useRefillFromRecord(
  initialData: UseItemFormProps["initialData"],
  pristineRef: MutableRefObject<ItemFormData>,
  setFormData: Dispatch<SetStateAction<ItemFormData>>,
) {
  const lastAppliedInitialDataRef = useRef<string>("");
  useEffect(() => {
    if (!initialData) return;

    // Compare by value: a new initialData literal on every render would loop the
    // effect.
    const serialized = JSON.stringify(initialData);
    if (serialized === lastAppliedInitialDataRef.current) return;
    lastAppliedInitialDataRef.current = serialized;

    // The item's `weight` is a computed total; the form edits the product's unit
    // weight, from the template.
    const displayData = { ...initialData, ...templateWeight(initialData) };
    delete displayData.template;
    if (initialData.quantity != null) {
      displayData.quantity = editableDecimal(initialData.quantity);
    }
    if (initialData.purchase_price != null) {
      displayData.purchase_price = editablePrice(initialData.purchase_price);
    }

    // What the record says now, laid over the form as it was last filled.
    const before = pristineRef.current;
    const filled: ItemFormData = {
      ...before,
      ...displayData,
      metadata: initialData.metadata || before.metadata || {},
      // The code lives on the product, where scans read it and the record's save writes
      // it, so the record's own column is usually empty.
      barcode: productCode(initialData) ?? before.barcode,
      sku: initialData.template?.sku ?? before.sku ?? "",
      min_quantity:
        initialData.min_quantity ??
        initialData.template?.min_quantity ??
        before.min_quantity ??
        "",
      ...templateFacts(initialData),
    };
    pristineRef.current = filled;
    // The record refetches under an open form when something else changes it (e.g.
    // freeing its label): typed changes stay, every other field follows the record.
    setFormData((prev) => ({ ...filled, ...changedSince(before, prev) }));
  }, [initialData, pristineRef, setFormData]);
}

/** The form's fields, and every unit change applied to them so far. */
interface FormState {
  data: ItemFormData;
  restatements: Restatement[];
}

/**
 * React may run a state update more than once or in a later render, so what a change
 * did to the quantity is part of the state and announced after it renders.
 */
function useFormState(
  initial: () => ItemFormData,
  t: (key: string, opts?: Record<string, unknown>) => string,
) {
  const [{ data, restatements }, setState] = useState<FormState>(() => ({
    data: initial(),
    restatements: [],
  }));

  const setFormData = useCallback((action: SetStateAction<ItemFormData>) => {
    setState((prev) => {
      const next = typeof action === "function" ? action(prev.data) : action;
      return next === prev.data ? prev : { ...prev, data: next };
    });
  }, []);

  /**
   * Moves the form to another unit. `restate` gets the fields held when the update is
   * applied.
   */
  const restateFormData = useCallback(
    (toUomId: string, restate: (held: ItemFormData) => Restatement) => {
      setState(({ data: held, restatements: earlier }) => {
        const restated = restate(held);
        return {
          data: { ...held, uom_id: toUomId, quantity: restated.after },
          restatements: [...earlier, restated],
        };
      });
    },
    [],
  );

  const announcedRef = useRef(0);
  useEffect(() => {
    const unannounced = restatements.slice(announcedRef.current);
    announcedRef.current = restatements.length;
    for (const restated of unannounced) announceRestatedQuantity(restated, t);
  }, [restatements, t]);

  return { formData: data, setFormData, restateFormData };
}

export function useItemForm({
  initialData,
  categories,
  storageScope,
  keepStorageId,
  scanned,
  onSubmit,
  form = "item_create",
}: UseItemFormProps) {
  const { t } = useTranslation(["items", "common"]);
  const tDyn = makeTDynamic(t);
  const { lastItem, setLastItem } = useFormMemoryStore();
  // A warehouse catalogues goods before they arrive, so a new product starts with no
  // amount and saves 0; a home keeps one piece. Warehouse means the organization's
  // profile or its one focused module.
  const warehouseProfile = useIsWarehouseWorkspace();
  const defaultQuantity = warehouseProfile ? "" : "1";
  // A home is asked what the whole amount cost; the record keeps a unit's.
  const pricedAsBought = useIsHomeProfile() && form === "item_create";

  const { formData, setFormData, restateFormData } = useFormState(
    () => initialFormState(initialData, lastItem, defaultQuantity),
    t,
  );
  const quantityTouchedRef = useRef(false);
  // The one-piece prefill is not a measured amount, so switching the unit leaves it at
  // 1 instead of turning it into 0.001 kg.
  const defaultQuantityUntouchedRef = useRef(initialData?.quantity == null);

  /**
   * The form as last filled from the record, for detecting unsaved changes. Seeded from
   * the initial state for a form never re-filled.
   */
  const pristineRef = useRef<ItemFormData>(formData);
  useRefillFromRecord(initialData, pristineRef, setFormData);

  // The profile can arrive after first paint: drop the home default then, only while it
  // is still the untouched prefill.
  useEffect(() => {
    if (!warehouseProfile || quantityTouchedRef.current) return;
    if (form !== "item_create" || initialData?.quantity != null) return;
    if (pristineRef.current.quantity === "1") {
      pristineRef.current = { ...pristineRef.current, quantity: "" };
    }
    setFormData((prev) =>
      prev.quantity === "1" ? { ...prev, quantity: "" } : prev,
    );
  }, [warehouseProfile, form, initialData, setFormData]);

  /** See `useSoleStorageSeed`. */
  const { soleId, chosenOffered } = useStorageOffer(
    storageScope,
    formData.location_id as string,
    keepStorageId,
  );
  useSoleStorageSeed({
    soleId,
    chosenOffered,
    storageLocationId: formData.location_id,
    setFormData,
    pristineRef,
  });

  const [errors, setErrors] = useState<Record<string, string>>({});
  const runModuleRules = useModuleValidation(form);
  /** The record's unit; the edit form reads "changed the unit" against it. */
  const initialUomId =
    typeof initialData?.uom_id === "string" ? initialData.uom_id : undefined;

  const { data: uomCategories } = useUoms();

  /**
   * Moves the form to another unit, restating the quantity from `fromUomId`, else from
   * the unit held when the update is applied.
   */
  const changeUnit = useCallback(
    (toUomId: string, fromUomId?: string) => {
      const keepsQuantity = defaultQuantityUntouchedRef.current;
      restateFormData(toUomId, (held) => {
        // Read the held fields, not the starting render's: a prefill landing in between
        // would restate from a replaced unit.
        const from = findUom(uomCategories, fromUomId ?? held.uom_id);
        const to = findUom(uomCategories, toUomId);
        const after = keepsQuantity
          ? held.quantity
          : convertQuantity(held.quantity, from, to);
        return { before: held.quantity, after, from, to };
      });
    },
    [uomCategories, restateFormData],
  );

  /**
   * The catalogue's unit for this product and the confirmation a different choice
   * needs; see `useUnitChoice`.
   */
  const adoptTemplateUnit = useCallback(
    (uomId: string) => {
      setFormData((prev) =>
        prev.uom_id === uomId ? prev : { ...prev, uom_id: uomId },
      );
    },
    [setFormData],
  );

  const revertToTemplateUnit = useCallback(
    (chosenUomId: string, templateUomId: string) =>
      changeUnit(templateUomId, chosenUomId),
    [changeUnit],
  );

  const {
    templateUnit,
    templateUomId,
    pendingUnitChoice,
    resolveUnitChoice,
    askIfDifferent,
    isConfirmedChoice,
    isDifferentFromTemplate,
    lacksPieceMeasure,
    unitLookupFailed,
    retryUnitLookup,
    matchedTemplate,
  } = useUnitChoice({
    active: form === "item_create",
    name: formData.name as string | undefined,
    barcode: formData.barcode as string | undefined,
    onAdoptTemplateUnit: adoptTemplateUnit,
    onRevertToTemplateUnit: revertToTemplateUnit,
  });

  // A new record of a product with a shelf life is dated from it; the date stays
  // editable.
  const setExpiry = useCallback(
    (date: string) => setFormData((prev) => ({ ...prev, expiry_date: date })),
    [setFormData],
  );
  const proposedExpiry = useProposedExpiry(
    form === "item_create" ? matchedTemplate : null,
    formData.expiry_date,
    setExpiry,
  );
  /** The days the product keeps frozen: a freeze date proposes the expiry. */
  const frozenDays =
    form === "item_create"
      ? matchedTemplate?.frozenShelfLifeDays
      : initialData?.template?.frozen_shelf_life_days;

  // Read by id: the form needs the place's type and fields, not the whole catalogue.
  const { byId: chosenPlace } = useLocationsById([
    formData.location_id as string,
  ]);
  const selectedStorage = chosenPlace.get(formData.location_id as string);

  const selectedStorageType = useMemo(
    () => selectedStorage?.location_type ?? undefined,
    [selectedStorage],
  );

  const selectedCategory = useMemo(
    () => categories?.find((c) => c.id === formData.category_id),
    [categories, formData.category_id],
  );

  // No unit is preset on a new item: the backend decides it (a matched template's unit
  // wins, else pieces). A form sending pcs would overrule the template, so the selector
  // starts empty and the saved record shows the applied unit.

  const uomCategoryName = useMemo(
    () => getUomCategoryName(uomCategories, formData.uom_id),
    [uomCategories, formData.uom_id],
  );

  const profileContext = useProfileContext();
  // Visibility rules (profile context, location's tracked fields, inventory-value
  // switch) live in this sibling hook.
  const ownDefinitions = useFieldDefinitions({
    selectedCategory,
    selectedStorage,
    uomCategoryName,
    scannedAsFood: Boolean(formData.metadata?.off_enriched),
    isCreate: form === "item_create",
  });
  const fieldDefinitions = useMemo(
    () => withBatchFields(ownDefinitions, scanned),
    [ownDefinitions, scanned],
  );

  const handleInputChange = useCallback(
    (name: string, value: unknown, isMetadata: boolean = false) => {
      if (isMetadata) {
        setFormData((prev) => ({
          ...prev,
          metadata: {
            ...prev.metadata,
            [name]: value,
          },
        }));
      } else {
        const strValue = value as string;
        if (name === "quantity") {
          quantityTouchedRef.current = true;
          defaultQuantityUntouchedRef.current = false;
        }
        if (name === "uom_id") {
          // The server refuses an unconfirmed unit the matched product is not counted
          // in (docs/subsystems/UOM.md), so ask at pick time. See `useUnitChoice`.
          askIfDifferent(strValue);
          changeUnit(strValue);
        } else {
          // A category change that drops a filled value from the submission must say
          // so.
          if (name === "category_id" && strValue !== formData.category_id) {
            warnIfCategoryHidesFilledFields(
              fieldDefinitions,
              categories?.find((c) => c.id === strValue),
              selectedStorage,
              uomCategoryName,
              formData,
              t,
              (f) => getLabel(f, tDyn),
              scanned,
              profileContext,
            );
          }
          setFormData(
            (prev) =>
              ({
                ...prev,
                [name]: strValue,
                ...frozenExpiry(name, strValue, frozenDays),
              }) as ItemFormData,
          );
        }
      }

      // The weight's unit is picked inside the weight field, and shares its message.
      const field = name === "weight_uom_id" ? "weight" : name;
      const typedError = isMetadata
        ? undefined
        : typedValueError(field, field === name ? value : formData.weight, t);
      if (errors[field] !== typedError) {
        setErrors((prev) => {
          const { [field]: _, ...rest } = prev;
          return typedError ? { ...rest, [field]: typedError } : rest;
        });
      }
    },
    [
      errors,
      changeUnit,
      setFormData,
      formData,
      t,
      tDyn,
      categories,
      selectedStorage,
      uomCategoryName,
      fieldDefinitions,
      askIfDifferent,
      frozenDays,
      scanned,
      profileContext,
    ],
  );

  const handleMetadataChange = useCallback(
    (key: string, value: unknown) => {
      handleInputChange(key, value, true);
    },
    [handleInputChange],
  );

  // Set below: the save press registers the unit question it raised.
  const rememberQuestionRef = useRef<(q: PendingUnitChoice | null) => void>();

  const submit = useCallback(
    (e?: React.FormEvent) => {
      if (e) e.preventDefault();

      const newErrors = fieldRuleErrors(fieldDefinitions, formData, t);

      const nameError = typedValueError("name", formData.name, t);
      if (nameError) newErrors.name = nameError;
      if (!formData.location_id) {
        newErrors.location_id = t("items:validation.storageRequired");
      } else if (chosenOffered === false) {
        newErrors.location_id = t("items:validation.storageUnavailable");
      }

      // Pieces of something weighed or poured convert only by what one measures.
      if (
        fieldDefinitions.some((f) => f.key === "weight" && f.visible) &&
        isConfirmedChoice(formData.uom_id) &&
        lacksPieceMeasure(
          formData.uom_id,
          formData.weight,
          formData.weight_uom_id,
        )
      ) {
        newErrors.weight ??= t("items:validation.pieceMeasureRequired", {
          unit: unitLabel(t, templateUnit?.uomSymbol),
        });
      }

      // Module rules run last and never overwrite a core message.
      for (const [field, message] of Object.entries(
        runModuleRules(formData as Record<string, unknown>),
      )) {
        if (!newErrors[field]) newErrors[field] = message;
      }

      if (Object.keys(newErrors).length > 0) {
        setErrors(newErrors);
        // The first problem may be far below the button; without this the press looks
        // dead.
        focusFirstInvalidField(Object.keys(newErrors));
        return;
      }

      // Without the catalogue's answer the unit question is skipped and the server
      // refuses the save: say so and retry.
      if (unitLookupFailed) {
        toast.error(t("items:messages.unitLookupFailed"));
        retryUnitLookup();
        return;
      }

      const chosenUomId = formData.uom_id;
      // An unconfirmed unit here means it was set on a path that never asked: ask now
      // and hold the save until answered.
      if (
        isDifferentFromTemplate(chosenUomId) &&
        !isConfirmedChoice(chosenUomId)
      ) {
        // The answer to the question this press raised carries the save on.
        rememberQuestionRef.current?.(askIfDifferent(chosenUomId));
        return;
      }

      const submission = settleUnitOnPayload(
        buildSubmissionPayload(
          formData as Record<string, unknown>,
          fieldDefinitions,
          form === "item_create" ? "create" : "update",
        ),
        chosenUomId,
        { templateUomId, isConfirmedChoice, initialUomId },
      );

      const { purchase_price: paid, quantity } = submission;
      if (pricedAsBought && paid && quantity) {
        submission.purchase_price = pricePerUnit(
          Number(paid),
          Number(quantity),
        );
      }

      // Only a new product feeds batch memory: a correction on one item must not become
      // the next new item's default.
      if (form === "item_create") setLastItem(submission);
      onSubmit(submission);
    },
    [
      formData,
      onSubmit,
      t,
      fieldDefinitions,
      setLastItem,
      runModuleRules,
      form,
      chosenOffered,
      askIfDifferent,
      isConfirmedChoice,
      isDifferentFromTemplate,
      lacksPieceMeasure,
      templateUnit,
      unitLookupFailed,
      retryUnitLookup,
      templateUomId,
      initialUomId,
      pricedAsBought,
    ],
  );

  const { answerUnitChoice, rememberQuestion } = useSaveAfterUnitAnswer(
    pendingUnitChoice,
    resolveUnitChoice,
    submit,
  );
  rememberQuestionRef.current = rememberQuestion;

  /**
   * Unsaved changes. Compared key by key: serialising the whole object would report
   * untouched forms as edited when the key order differs.
   */
  const isDirty = useMemo(() => {
    const pristine = pristineRef.current as Record<string, unknown>;
    const current = formData as Record<string, unknown>;
    const keys = new Set([...Object.keys(pristine), ...Object.keys(current)]);
    for (const key of keys) {
      // The template's own unit is not the reader's change: the payload leaves it out
      // (see `submit`), and counting it would mark every known new product as edited.
      if (key === "uom_id" && templateUomId === current.uom_id) {
        continue;
      }
      if (JSON.stringify(pristine[key]) !== JSON.stringify(current[key])) {
        return true;
      }
    }
    return false;
  }, [formData, templateUomId]);

  return {
    formData,
    setFormData,
    isDirty,
    errors,
    setErrors,
    fieldDefinitions,
    /** For `extractApiError`: names the field a refused save is about. */
    fieldNames: apiFieldNames(fieldDefinitions, (f) => getLabel(f, tDyn)),
    handleInputChange,
    handleMetadataChange,
    submit,
    selectedStorageType,
    /**
     * Whether the picker offers the field's place; `undefined` while unknown or
     * unchecked.
     */
    storageOffered: chosenOffered,
    /**
     * Category of the selected unit ("Weight", "Count", …): whether the item is counted
     * or weighed.
     */
    uomCategoryName,
    /** The matched template's unit, when the catalogue knows the typed product. */
    templateUnit,
    /** A chosen unit the template does not keep, waiting on the reader. */
    pendingUnitChoice: askableOnForm(
      pendingUnitChoice,
      fieldDefinitions.some((f) => f.key === "weight" && f.visible),
    ),
    resolveUnitChoice: answerUnitChoice,
    /** The date the product's shelf life last proposed, or "". */
    proposedExpiry,
  };
}
