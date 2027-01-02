import { useState, useEffect, useMemo, useRef } from "react";
import { logger } from "@/utils/logger";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { useAppMutation } from "@/lib/api/mutationFactory";
import {
  apiErrorStatus,
  extractApiError,
  extractFieldValidationError,
  followUpError,
} from "@/lib/errors";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { labelsApi } from "@/lib/api/labels";
import { itemsApi } from "@/lib/api/items";
import { visionApi } from "@/lib/api/vision";
import { attachmentsApi } from "@/lib/api/attachments";
import { useScanStore } from "@/store/scanStore";
import { useModules } from "@/contexts/ModulesContext";
import { compressImage } from "@/lib/imageUtils";
import { useItemForm, ItemFormData } from "./useItemForm";
import { focusFirstInvalidField } from "../utils/focusFirstInvalidField";
import { useMissingPicks } from "./useMissingPicks";
import { useFormGuard } from "@/hooks/useFormGuard";
import { batchFields, type ScannedBatch } from "../lib/scannedBatch";
import {
  lotDateConflictsFrom,
  type LotDateConflict,
} from "@/modules/shared/lib/lotDateConflicts";
import type {
  Item,
  VisionExtractResult,
  VisionNutritionFields,
  LabelAssignRequest,
  ItemCreate,
} from "@/types";
import {
  QUICK_ADD_STORAGE_SCOPE,
  useQuickAddStorages,
} from "@/modules/inventory/hooks/useQuickAddStorages";
import {
  useAllCategories,
  useScopedCategories,
} from "@/modules/shared/hooks/useCategories";

/** What the form saves: a scan's save also settles the date of a lot. */
type QuickAddPayload = Partial<ItemCreate> &
  Pick<
    Partial<LabelAssignRequest>,
    "lot_name" | "expiry_suggested" | "rejected_expiry_date"
  >;

interface UseQuickAddProps {
  labelCode?: string;
  initialStorageId?: string;
  initialData?: Partial<ItemFormData>;
  /**
   * What the scanned code says of the pack. Another object is another scan: its date
   * and lot replace the fields, typed over or not.
   */
  scanned?: ScannedBatch;
  contextTag?: string;
  onSuccess: (newItem?: Item) => void;
}

/**
 * Two category lists: the full catalogue resolves the record's category and the label's
 * purpose; the picker offers the scoped set, as the product list does, so a "product"
 * form does not move a record into a module. A category the record deliberately carries
 * (from `initialData` or the label's purpose) stays offered even if a module's.
 *
 * A failed refresh still has its cached list, so only a missing one counts as failed.
 */
function useQuickAddCategories(
  initialCategoryId: string | null | undefined,
  contextTag: string | undefined,
) {
  const {
    data: allCategories,
    error: allCategoriesError,
    refetch: refetchAllCategories,
  } = useAllCategories();
  const deliberateCategoryId =
    initialCategoryId ??
    (contextTag && allCategories
      ? allCategories.find((c) => c.context_tag === contextTag)?.id
      : undefined) ??
    null;
  const {
    scoped: scopedCategories,
    error: scopedCategoriesError,
    refetch: refetchScopedCategories,
  } = useScopedCategories(deliberateCategoryId);
  const missingListError =
    (!allCategories && allCategoriesError) ||
    (!scopedCategories && scopedCategoriesError);
  const categoriesFailure = missingListError
    ? {
        error: missingListError,
        retry: () => {
          void refetchAllCategories();
          refetchScopedCategories();
        },
      }
    : null;
  return { allCategories, scopedCategories, categoriesFailure };
}

export function useQuickAdd({
  labelCode,
  initialStorageId,
  initialData,
  scanned,
  contextTag,
  onSuccess,
}: UseQuickAddProps) {
  const { t } = useTranslation([
    "scan",
    "common",
    "items",
    "categories",
    "labels",
  ]);
  const tDyn = makeTDynamic(t);
  const {
    lastStorageId,
    lastCategoryId,
    setLastUsed,
    clearLastUsed,
    storageContext,
  } = useScanStore();

  // The form, not the camera, opens first: on a desktop without a camera Vision AI is a
  // dead end, and it also needs a configured LLM.
  const [chosenTab, setActiveTab] = useState<"vision" | "manual">("manual");

  // With the vision module off its requests are refused: the screens hide the tab, and
  // this keeps a stale "vision" choice from surviving.
  const { enabledModules } = useModules();
  const visionEnabled = enabledModules.includes("vision");
  const activeTab = visionEnabled ? chosenTab : "manual";

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [imagePreview, setImagePreview] = useState<string | null>(
    initialData?.image_url ?? null,
  );

  const {
    noStorages,
    hasHidden: hasHiddenStorages,
    isError: isStoragesError,
    error: storagesError,
    refetch: refetchStorages,
  } = useQuickAddStorages();
  const { allCategories, scopedCategories, categoriesFailure } =
    useQuickAddCategories(initialData?.category_id, contextTag);

  const { rememberedStorageId, rememberedCategoryId, heldFromMemory } =
    rememberedPicks(initialData, initialStorageId, {
      storageContext,
      lastStorageId,
      lastCategoryId,
    });

  /** The lot on record with another date, and the save waiting on it. */
  const [lotDateQuestion, setLotDateQuestion] = useState<{
    conflict: LotDateConflict;
    payload: QuickAddPayload;
    /** Why the last answer was not saved. */
    refusal?: string;
  } | null>(null);

  const pendingFiles = useRef<Record<string, File>>({});
  const pendingImage = useRef<File | null>(null);

  const handleFileSelect = (fieldKey: string, file: File) => {
    pendingFiles.current[fieldKey] = file;
  };

  const handleImageSelect = (file: File) => {
    pendingImage.current = file;
    const reader = new FileReader();
    reader.onloadend = () => setImagePreview(reader.result as string);
    reader.readAsDataURL(file);
  };

  const assignMutation = useAppMutation(
    (data: QuickAddPayload) =>
      labelCode
        ? labelsApi.assign(labelCode, data as LabelAssignRequest)
        : itemsApi.create(data as ItemCreate),
    async (qc, newItem) => {
      setLotDateQuestion(null);
      // A category-less save clears the remembered category rather than leaving it for
      // the next form.
      setLastUsed(newItem.location_id, newItem.category_id ?? undefined);

      const fileEntries = Object.entries(pendingFiles.current);
      if (fileEntries.length > 0) {
        try {
          const uploads = await Promise.all(
            fileEntries.map(async ([fieldKey, file]) => {
              const attachment = await attachmentsApi.upload(newItem.id, file);
              return { fieldKey, url: `/uploads/${attachment.file_path}` };
            }),
          );
          const metaUpdates = Object.fromEntries(
            uploads.map(({ fieldKey, url }) => [fieldKey, url]),
          );
          await itemsApi.update(newItem.id, {
            // The contract requires the flag; this write touches metadata only.
            unit_confirmed_over_template: false,
            metadata: { ...newItem.metadata, ...metaUpdates },
          });
        } catch (error) {
          toast.error(
            followUpError(
              error,
              t("items:messages.fileUploadFailedAttachment"),
            ),
          );
        }
        pendingFiles.current = {};
      }

      if (pendingImage.current) {
        try {
          const { image_url } = await itemsApi.uploadImage(
            newItem.id,
            pendingImage.current,
          );
          setImagePreview(image_url);
        } catch (error) {
          toast.error(
            followUpError(error, t("items:messages.fileUploadFailed")),
          );
        }
        pendingImage.current = null;
      }

      qc.invalidateQueries();
      toast.success(t("labels:quickAdd.success"));
      onSuccess(newItem);
    },
    {
      onError: (error: unknown, payload) => {
        const [conflict] = lotDateConflictsFrom(error);
        if (conflict) {
          setLotDateQuestion({ conflict, payload });
          return;
        }
        // A 4xx is shown by the toast with the shared mapper's localized message, not
        // the raw pydantic `${loc}: ${msg}`; only a 5xx is logged.
        if ((apiErrorStatus(error) ?? 500) >= 500) {
          logger.error("[QuickAdd] error:", error);
        }
        const fallback = t("labels:quickAdd.error");
        const reason = extractApiError(error, fallback, fieldNames);
        // A value the server refused is marked where it was typed, too.
        const refused: Record<string, string> = {};
        for (const apiKey of Object.keys(fieldNames)) {
          const message = extractFieldValidationError(error, apiKey);
          // The form's unit weight travels as `weight_value`.
          const key = apiKey === "weight_value" ? "weight" : apiKey;
          if (message) refused[key] = message;
        }
        // The question stays open with the reason, unless a field under it needs the
        // correction.
        if (payload.rejected_expiry_date && Object.keys(refused).length === 0) {
          setLotDateQuestion((prev) => prev && { ...prev, refusal: reason });
          return;
        }
        setLotDateQuestion(null);
        toast.error(reason, { duration: 5000 });
        setErrors(refused);
        focusFirstInvalidField(Object.keys(refused));
      },
    },
  );

  const memoizedInitialData = useMemo(() => {
    let categoryId = initialData?.category_id || rememberedCategoryId;

    // Auto-select first category matching contextTag
    if (!categoryId && contextTag && allCategories) {
      const matched = allCategories.find((c) => c.context_tag === contextTag);
      if (matched) categoryId = matched.id;
    }

    return {
      ...initialData,
      ...batchFields(scanned, initialData?.expiry_date),
      name: initialData?.name || "",
      brand: initialData?.brand || "",
      location_id:
        initialData?.location_id ||
        initialStorageId ||
        storageContext?.id ||
        rememberedStorageId,
      category_id: categoryId,
      uom_id: initialData?.uom_id || undefined,
    };
  }, [
    initialData,
    scanned,
    initialStorageId,
    storageContext?.id,
    rememberedStorageId,
    rememberedCategoryId,
    contextTag,
    allCategories,
  ]);

  const {
    formData,
    setFormData,
    isDirty,
    errors,
    setErrors,
    fieldDefinitions,
    fieldNames,
    handleInputChange,
    handleMetadataChange,
    submit,
    templateUnit,
    pendingUnitChoice,
    resolveUnitChoice,
    storageOffered,
    proposedExpiry,
  } = useItemForm({
    initialData: memoizedInitialData,
    categories: allCategories,
    storageScope: QUICK_ADD_STORAGE_SCOPE,
    keepStorageId: initialStorageId ?? null,
    scanned,
    onSubmit: (data: QuickAddPayload) =>
      assignMutation.mutate(
        data.lot_name &&
          !scanned?.expiryDate &&
          data.expiry_date === proposedExpiry.current
          ? { ...data, expiry_suggested: true }
          : data,
      ),
  });

  const writtenScan = useRef(scanned);
  useEffect(() => {
    if (writtenScan.current === scanned) return;
    writtenScan.current = scanned;
    setFormData((prev) => ({ ...prev, ...batchFields(scanned) }));
  }, [scanned, setFormData]);

  const answerLotDate = (chosen: string, rejected: string) => {
    if (!lotDateQuestion) return;
    setLotDateQuestion({ ...lotDateQuestion, refusal: undefined });
    setFormData((prev) => ({ ...prev, expiry_date: chosen }));
    assignMutation.mutate({
      ...lotDateQuestion.payload,
      expiry_date: chosen,
      rejected_expiry_date: rejected,
    });
  };

  // Registered here, once, for the add page and QuickAddModal. The modal needs it too:
  // the command palette opens over it and navigates, dropping a dirty form without
  // asking.
  useFormGuard(isDirty, t("labels:quickAdd.guardName", "The product form"));

  // A remembered pick the picker cannot offer does not seed the field; see
  // `useMissingPicks`.
  useMissingPicks({
    storageOffered,
    categories: scopedCategories,
    formData,
    setFormData,
    remembered: heldFromMemory,
  });

  /**
   * Which fields are filled only from the previous product. Derived, so clearing one
   * drops the notice.
   */
  const carriedOver = {
    storage:
      Boolean(rememberedStorageId) &&
      formData.location_id === rememberedStorageId,
    category:
      Boolean(rememberedCategoryId) &&
      formData.category_id === rememberedCategoryId,
  };

  // Empties the fields and the memory, or the next form would fill them again.
  const clearCarriedOver = () => {
    clearLastUsed();
    setFormData((prev) => ({
      ...prev,
      ...(carriedOver.storage ? { location_id: "" } : {}),
      ...(carriedOver.category ? { category_id: "" } : {}),
    }));
  };

  /** Reads the photos into the form. Resolves true when nothing was read. */
  const handleVisionAI = async (files: File[]): Promise<boolean> => {
    if (files.length === 0) return false;
    setIsAnalyzing(true);
    try {
      const compressedFiles = await Promise.all(
        files.map((file) => compressImage(file)),
      );

      const visionData: VisionExtractResult = await visionApi.extract(
        compressedFiles,
        contextTag,
      );
      // A blurry or wrong photo answers 200 with every field null: an empty reading,
      // not an error.
      if (!carriesValue(visionData)) return true;
      const nutrition = visionData.extra?.nutrition;
      // A resolver-recognised barcode's name and brand come from a catalogue, so they
      // win over the photo reading; only those two, so the expiry date read off the
      // pack stays.
      const resolved = visionData.resolved;
      const resolvedMeta = (resolved?.metadata ?? {}) as {
        nutrition?: Record<string, unknown>;
        ingredients?: string;
        off_enriched?: boolean;
      };

      // Match against the offered categories: the save would drop one the field cannot
      // show.
      let matchedCategoryId = "";
      if (visionData.category) {
        const catName = visionData.category.toLowerCase();
        const matched = scopedCategories?.find(
          (c) =>
            c.name.toLowerCase() === catName ||
            (c.code &&
              String(tDyn(`categories:codes.${c.code}`)).toLowerCase() ===
                catName),
        );
        if (matched) {
          matchedCategoryId = matched.id;
        } else {
          toast(`${t("scan:aiSuggestion")}: "${visionData.category}"`, {
            duration: 4000,
            icon: "💡",
          });
        }
      }

      // Without a name, only what lands in a form field counts as read; a barcode,
      // production date or unmatched category has none.
      const hasName = Boolean(resolved?.name || visionData.name);
      const filled = fieldsFilledByReading(
        visionData,
        resolvedMeta,
        nutrition,
        matchedCategoryId,
      );
      if (!hasName && filled.length === 0) return !visionData.category;

      setFormData((prev) =>
        visionFormPatch(
          prev,
          visionData,
          resolved,
          resolvedMeta,
          nutrition,
          matchedCategoryId,
        ),
      );

      // Take the reader to the form the reading went into, partial readings included.
      setActiveTab("manual");
      toast.success(readingSentence(hasName, filled, t));
      return false;
    } catch (error: unknown) {
      const msg = extractApiError(error, String(error));
      toast.error(t("errorAnalyzing", { ns: "scan", message: msg }));
      return false;
    } finally {
      setIsAnalyzing(false);
    }
  };

  return {
    activeTab,
    setActiveTab,
    visionEnabled,
    formData,
    setFormData,
    isDirty,
    errors,
    setErrors,
    fieldDefinitions,
    handleInputChange,
    handleMetadataChange,
    submit,
    templateUnit,
    pendingUnitChoice,
    resolveUnitChoice,
    lotDateConflict: lotDateQuestion?.conflict ?? null,
    lotDateRefusal: lotDateQuestion?.refusal ?? null,
    answerLotDate,
    dismissLotDate: () => setLotDateQuestion(null),
    isAnalyzing,
    imagePreview,
    setImagePreview,
    handleVisionAI,
    noStorages,
    hasHiddenStorages,
    carriedOver,
    clearCarriedOver,
    isStoragesError,
    storagesError,
    refetchStorages,
    categories: scopedCategories,
    categoriesFailure,
    assignMutation,
    handleFileSelect,
    handleImageSelect,
  };
}

/**
 * Where the form puts the product if nobody chooses. Tells an asked-for location from a
 * left-over one, which is marked on screen. `heldFromMemory` is wider than that mark: a
 * location scanned on an earlier visit is no choice of this form either.
 */
function rememberedPicks(
  asked: Partial<ItemFormData> | undefined,
  initialStorageId: string | undefined,
  memory: Pick<
    ReturnType<typeof useScanStore.getState>,
    "storageContext" | "lastStorageId" | "lastCategoryId"
  >,
) {
  const rememberedStorageId =
    !asked?.location_id && !initialStorageId && !memory.storageContext?.id
      ? (memory.lastStorageId ?? "")
      : "";
  const rememberedCategoryId = !asked?.category_id
    ? (memory.lastCategoryId ?? "")
    : "";
  return {
    rememberedStorageId,
    rememberedCategoryId,
    heldFromMemory: {
      storageId: rememberedStorageId || memory.storageContext?.id || "",
      categoryId: rememberedCategoryId,
    },
  };
}

/**
 * Whether a reading holds any value. Groups count by contents: with nutrition on, an
 * empty reading still carries `extra.nutrition` as nulls.
 */
function carriesValue(value: unknown): boolean {
  if (value === null || value === undefined || value === "") return false;
  if (typeof value === "object") return Object.values(value).some(carriesValue);
  return true;
}

type VisionReadField = "brand" | "expiry" | "weight" | "category" | "nutrition";

/** The fields a reading fills besides the name, in the order the toast names them. */
function fieldsFilledByReading(
  visionData: VisionExtractResult,
  resolvedMeta: { nutrition?: Record<string, unknown>; ingredients?: string },
  nutrition: VisionNutritionFields | undefined,
  matchedCategoryId: string,
): VisionReadField[] {
  const filled: Array<VisionReadField | null> = [
    visionData.resolved?.brand || visionData.brand ? "brand" : null,
    visionData.expiry_date ? "expiry" : null,
    visionData.weight_value ? "weight" : null,
    matchedCategoryId ? "category" : null,
    resolvedMeta.nutrition ||
    resolvedMeta.ingredients ||
    carriesValue(nutrition)
      ? "nutrition"
      : null,
  ];
  return filled.filter((f) => f !== null);
}

/** What the toast says once a reading has gone into the form. */
function readingSentence(
  hasName: boolean,
  filled: VisionReadField[],
  t: TFunction,
): string {
  if (hasName) return t("scan:dataRecognized");
  const names: Record<VisionReadField, string> = {
    brand: t("labels:quickAdd.visionReadField.brand"),
    expiry: t("labels:quickAdd.visionReadField.expiry"),
    weight: t("labels:quickAdd.visionReadField.weight"),
    category: t("labels:quickAdd.visionReadField.category"),
    nutrition: t("labels:quickAdd.visionReadField.nutrition"),
  };
  const fields = filled.map((f) => names[f]).join(", ");
  return t("labels:quickAdd.visionReadPartly", { fields });
}

/**
 * The form state a vision reading merges in. A resolver-recognised name and brand win
 * over the reading, but only those two: its missing expiry date must not displace the
 * one read off the pack.
 */
function visionFormPatch(
  prev: ItemFormData,
  visionData: VisionExtractResult,
  resolved: VisionExtractResult["resolved"],
  resolvedMeta: {
    nutrition?: Record<string, unknown>;
    ingredients?: string;
    off_enriched?: boolean;
  },
  nutrition: VisionNutritionFields | undefined,
  matchedCategoryId: string,
): ItemFormData {
  return {
    ...prev,
    name: resolved?.name || visionData.name || prev.name,
    brand: resolved?.brand || visionData.brand || prev.brand,
    expiry_date: visionData.expiry_date || prev.expiry_date,
    category_id:
      visionData.category && matchedCategoryId
        ? matchedCategoryId
        : prev.category_id || "",
    weight: visionData.weight_value
      ? String(visionData.weight_value)
      : prev.weight,
    metadata: {
      ...prev.metadata,
      off_enriched: Boolean(resolvedMeta.off_enriched),
      nutrition_source: resolved ? "resolver" : "vision_capture",
      weight_value: visionData.weight_value,
      // The nutrition module adds these to the reading when enabled; otherwise the form
      // keeps what it has. A catalogue entry beats a table read from a photo.
      nutrition:
        resolvedMeta.nutrition ??
        (nutrition
          ? { ...nutrition, ingredients: undefined }
          : prev.metadata?.nutrition),
      ingredients:
        resolvedMeta.ingredients ||
        nutrition?.ingredients ||
        prev.metadata?.ingredients,
    },
  };
}
