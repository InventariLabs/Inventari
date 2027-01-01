import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useLocation, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { toast } from "sonner";
import { Layers3, Loader2, Monitor, Save } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { useCanAddEquipment, useCanWrite } from "@/hooks/useCanWrite";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useFormGuard } from "@/hooks/useFormGuard";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { useScanCamera } from "@/hooks/useScanCamera";
import { useScanResolver } from "@/hooks/useScanResolver";
import { isNotFoundError } from "@/lib/errors";
import { isLabelCode, scanSubjectKind } from "@/lib/scan/scanSubject";
import QuickAddLocationModal from "@/modules/equipment/components/QuickAddLocationModal";
import BulkAddPanel from "@/modules/equipment/components/BulkAddPanel";
import { BulkAddOutcome } from "@/modules/equipment/components/BulkAddOutcome";
import { BatchLabelsSuccess } from "@/modules/equipment/components/BatchLabelsSuccess";
import EquipmentImageUpload from "@/modules/equipment/components/EquipmentImageUpload";
import { BasicInfoSection } from "@/modules/equipment/components/BasicInfoSection";
import { DynamicFieldsCard } from "@/modules/equipment/components/DynamicFieldsCard";
import { PurchaseNotesSection } from "@/modules/equipment/components/PurchaseNotesSection";
import { QueryError } from "@/components/ui/QueryResult";
import { ModelSelectCard } from "@/modules/equipment/components/ModelSelectCard";
import { useAllCategories } from "@/modules/shared/hooks/useCategories";
import { useEquipmentModels } from "@/modules/equipment/hooks/useEquipment";
import {
  useEquipmentForm,
  DEDICATED_KEYS,
  SERIAL_KEY,
} from "@/modules/equipment/hooks/useEquipmentForm";
import {
  ASSET_TAG_KEY,
  type BulkCreateFailure,
  type BulkLabelDownload,
} from "@/modules/equipment/hooks/useEquipmentBulkCreate";
import type { CategoryDTO, FieldDefinition, LabelScanView } from "@/types";
import LoadingSpinner from "@/components/LoadingSpinner";
import { AccessRefused } from "@/module-sdk";

/**
 * Visible fields with a `type`. The persisted `category_id` visibility flag has
 * neither type nor label and would render as a blank input.
 */
export function filterVisibleFields(
  fields: FieldDefinition[],
): FieldDefinition[] {
  return fields.filter((f) => f.visible !== false && f.type);
}

/** What the scan button beside Barcode / EAN made of a recognised code. */
export type BarcodeScanTarget =
  | { place: "barcode"; code: string; product: string | null }
  | { place: "label"; code: string }
  | { place: "elsewhere" };

/**
 * Where a code scanned into Barcode / EAN goes. A label QR is an address, not a
 * barcode: a blank label goes to the label field (saving links it), one already
 * linked is left to the resolver. A known barcode stays, with its product's
 * name to warn before saving.
 */
export function barcodeScanTarget(result: LabelScanView): BarcodeScanTarget {
  const kind = scanSubjectKind(result);
  if (
    kind === "storage" ||
    kind === "archivedLocation" ||
    kind === "document" ||
    kind === "archived"
  ) {
    return { place: "elsewhere" };
  }
  // The label provider's answer for a sticker bound to a record; no barcode
  // provider returns it.
  if (result.action === "show_quick_actions") {
    return { place: "elsewhere" };
  }
  const code = result.label_code;
  if (isLabelCode(code)) {
    return { place: "label", code };
  }
  return { place: "barcode", code, product: scannedProductName(result) };
}

/** The product a recognised code names, when the registry knows one. */
function scannedProductName(result: LabelScanView): string | null {
  return (
    result.message_params?.product ??
    result.stock_summary?.template?.name ??
    result.item?.name ??
    null
  );
}

/** Module-level so the page stays within its size gate. */
function applyBarcodeScan(
  result: LabelScanView,
  deps: {
    setLabelCode: (code: string) => void;
    closeScanner: () => void;
    recordBarcode: (code: string) => boolean;
    t: TFunction;
  },
): boolean {
  const target = barcodeScanTarget(result);
  if (target.place === "elsewhere") return false;
  if (target.place === "label") {
    deps.setLabelCode(target.code);
    deps.closeScanner();
    toast(deps.t("scan:result.labelReady"));
    return true;
  }
  if (target.product) {
    toast(deps.t("scan:result.product", { product: target.product }));
  }
  return deps.recordBarcode(target.code);
}

export interface EquipmentFormData {
  name: string;
  category_id: string;
  location_id: string;
  barcode: string;
  label_code: string;
  purchase_price: string;
  /** The stored price's currency. Not an input: a re-entered price is saved in the org's. */
  currency?: string;
  purchase_date: string;
  warranty_until: string;
  notes: string;
  // `unknown`: money, multi-select and boolean values keep their types.
  dynamic: Record<string, unknown>;
}

// Cancel goes where the task belongs (the edited asset or the list), not back
// in history, which may lead anywhere after a scan or deep link.
function cancelPath(editItemId: string | undefined): string {
  return editItemId ? `/equipment/${editItemId}` : "/equipment/assets";
}

/**
 * What the header names above the form: the edited asset, or the list when
 * there is no asset to go back to, one that did not load included. The list's
 * name is left to the menu.
 */
function levelAbove(
  editItemId: string | undefined,
  loadError: unknown,
  saved: { name: string } | null,
): { backTo: string; backLabel: string | undefined } {
  const assetId = loadError ? undefined : editItemId;
  return {
    backTo: cancelPath(assetId),
    backLabel: assetId ? saved?.name : undefined,
  };
}

/** What a scan hands over when it opens this page for a label it did not know. */
interface ScanPrefill {
  labelCode?: string;
  template?: {
    name?: string;
    brand?: string | null;
    location_id?: string | null;
    category_id?: string | null;
  };
}

/**
 * The category fields the form draws, without those the dedicated cards own. A
 * batch also drops serial and inventory number: each unit has its own.
 */
function categoryFields(
  category: CategoryDTO | undefined,
  batch: boolean,
): FieldDefinition[] {
  // The category's field definitions are open dicts on the wire.
  return filterVisibleFields(
    (category?.field_definitions ?? []) as FieldDefinition[],
  ).filter(
    (f) =>
      !DEDICATED_KEYS.has(f.key) &&
      !(batch && (f.key === SERIAL_KEY || f.key === ASSET_TAG_KEY)),
  );
}

interface BatchAddOutcomeProps {
  failure: BulkCreateFailure | null;
  onDownloadLabels: (labels: BulkLabelDownload) => void;
  isDownloadingLabels: boolean;
  onDone: () => void;
}

/** Renders nothing without a batch failure, so the page need not branch. */
function BatchAddOutcome({
  failure,
  onDownloadLabels,
  isDownloadingLabels,
  onDone,
}: BatchAddOutcomeProps) {
  if (!failure) return null;
  const labels = failure.labels;
  return (
    <BulkAddOutcome
      created={failure.created}
      failed={failure.failed}
      errors={failure.errors}
      labelsMissing={failure.labelsMissing}
      labelCount={labels?.count ?? 0}
      onDownloadLabels={labels ? () => onDownloadLabels(labels) : undefined}
      isDownloadingLabels={isDownloadingLabels}
      onDone={failure.retryEntries.length === 0 ? onDone : undefined}
    />
  );
}

/** What a reader without the write gets in the form's place. */
function FormReadOnly({ editItemId }: { editItemId: string | undefined }) {
  const { t } = useTranslation("equipment");
  const navigate = useNavigate();
  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="equipment" />
      {/* Points at where to look: the asset's card, else the register. */}
      <Button
        variant="outline"
        onClick={() =>
          navigate(editItemId ? `/equipment/${editItemId}` : "/equipment")
        }
      >
        {editItemId ? t("form.readOnlyOpenAsset") : t("list.back")}
      </Button>
    </div>
  );
}

export default function AddEquipmentPage() {
  const { t } = useTranslation(["equipment", "common"]);
  const navigate = useNavigate();
  const location = useLocation();

  const canWrite = useCanWrite("equipment");
  const canAddEquipment = useCanAddEquipment();
  const { id: editItemId } = useParams<{ id?: string }>();
  const state = (location.state ?? {}) as ScanPrefill;

  const {
    form,
    set,
    setDynamic,
    fieldErrors,
    categoryRequired,
    handleModelSelect,
    handleSubmit,
    handleBulkSubmit,
    downloadBulkLabels,
    downloadLabels,
    clearBulkLabelResult,
    isSubmitting,
    isBulkSubmitting,
    isFetchingItem,
    loadError,
    retryLoad,
    isDownloadingLabels,
    isEditMode,
    handedOut,
    selectedModelId,
    currentImageUrl,
    bulkLabelResult,
    bulkFailure,
    imageFile,
    setImageFile,
    deleteImageFlag,
    setDeleteImageFlag,
  } = useEquipmentForm(editItemId, state);
  const [showAddLocation, setShowAddLocation] = useState(false);
  const [mode, setMode] = useState<"single" | "batch">("single");
  const [scanOpen, setScanOpen] = useState(false);

  // Unsaved-input guard. The pristine snapshot freezes once the edit read has
  // settled; until then the form is still filling itself.
  const pristineForm = useRef<EquipmentFormData | null>(null);
  if (pristineForm.current === null && !isFetchingItem) {
    pristineForm.current = form;
  }
  const isFormDirty = useMemo(() => {
    const pristine = pristineForm.current;
    if (pristine === null) return false;
    const keys = new Set([
      ...Object.keys(pristine),
      ...Object.keys(form),
    ] as (keyof EquipmentFormData)[]);
    for (const key of keys) {
      // Key by key, as useItemForm does: stringifying the whole object would flag a
      // mere key reorder.
      if (JSON.stringify(pristine[key]) !== JSON.stringify(form[key])) {
        return true;
      }
    }
    return false;
  }, [form]);
  useFormGuard(isFormDirty, t("form.guardName", "The asset form"));

  const recordBarcode = useCallback(
    (code: string) => {
      set("barcode", code);
      setScanOpen(false);
      return true;
    },
    [set],
  );

  // Through the shared registry, so a scanned location, document or label is
  // named or routed (see barcodeScanTarget), not stored as a barcode.
  const { resolve } = useScanResolver({
    handle: (result) =>
      applyBarcodeScan(result, {
        setLabelCode: (code) => set("label_code", code),
        closeScanner: () => setScanOpen(false),
        recordBarcode,
        t,
      }),
    acceptUnrecognized: recordBarcode,
  });

  const {
    isCameraActive,
    scannerError,
    isTorchOn,
    toggleTorch,
    restartCamera,
  } = useScanCamera({
    open: scanOpen,
    onCodeScanned: (code) => void resolve(code),
  });

  const { setHeader } = useModulePageHeader();
  const { backTo, backLabel } = levelAbove(
    editItemId,
    loadError,
    pristineForm.current,
  );
  useEffect(() => {
    setHeader({
      title: isEditMode
        ? t("form.editTitle", "Edit Asset")
        : t("form.addTitle", "Add Asset"),
      backTo,
      backLabel,
      statusBadge: state.labelCode ? (
        <span className="text-xs font-mono text-on-secondary bg-surface-raised px-2 py-1 rounded">
          {state.labelCode}
        </span>
      ) : undefined,
    });
  }, [backLabel, backTo, isEditMode, setHeader, state.labelCode, t]);

  const {
    data: allCategories = [],
    isError: categoriesFailed,
    error: categoriesError,
    refetch: refetchCategories,
  } = useAllCategories();
  const pickersFailed = categoriesFailed;
  const models = useEquipmentModels();

  const equipmentCategories = useMemo(
    () =>
      allCategories.filter((c: CategoryDTO) => c.context_tag === "equipment"),
    [allCategories],
  );

  const activeCategory = useMemo(
    () =>
      equipmentCategories.find((c: CategoryDTO) => c.id === form.category_id),
    [equipmentCategories, form.category_id],
  );

  const isBatchCreate = !isEditMode && mode === "batch";
  const visibleFields = useMemo(
    () => categoryFields(activeCategory, isBatchCreate),
    [activeCategory, isBatchCreate],
  );

  // Reachable by address, so hiding the buttons that lead here is not enough.
  if (!canWrite) {
    return <FormReadOnly editItemId={editItemId} />;
  }

  // Adding needs a location and category; an edited asset has both, so reading
  // access is enough to open it.
  if (!editItemId && !canAddEquipment) {
    return <AccessRefused permission="equipment:read" />;
  }

  if (isFetchingItem) {
    return (
      <div className="space-y-4 md:space-y-6">
        <LoadingSpinner />
      </div>
    );
  }

  // Saving an unfilled form would overwrite the record, so only the failure is
  // shown.
  if (loadError) {
    return isNotFoundError(loadError) ? (
      <RecordNotFound
        title={t("detail.not_found")}
        backTo="/equipment/assets"
        backLabel={t("list.back")}
      />
    ) : (
      <QueryError
        error={loadError}
        message={t("form.errors.loadFailed", "Failed to load asset")}
        onRetry={retryLoad}
      />
    );
  }

  if (bulkLabelResult) {
    return (
      <div className="space-y-4 md:space-y-6">
        <BatchLabelsSuccess
          count={bulkLabelResult.count}
          printTarget={{ labelIds: bulkLabelResult.labelIds }}
          printOptions={{ qrOnly: bulkLabelResult.qrOnly }}
          onDownload={downloadBulkLabels}
          isDownloading={isDownloadingLabels}
          onDone={() => {
            clearBulkLabelResult();
            navigate("/equipment/assets", { replace: true });
          }}
        />
      </div>
    );
  }

  // `replace` keeps the abandoned form out of Back.
  const handleCancel = () =>
    navigate(cancelPath(editItemId), { replace: true });

  return (
    <div className="space-y-4 md:space-y-6">
      {!isEditMode ? (
        <Tabs
          defaultValue="single"
          value={mode}
          onValueChange={(value) => setMode(value as "single" | "batch")}
          panels={false}
        >
          <TabsList className="w-full sm:w-fit">
            <TabsTrigger value="single" icon={<Monitor size={16} />}>
              {t("mode.single", "Single")}
            </TabsTrigger>
            <TabsTrigger value="batch" icon={<Layers3 size={16} />}>
              {t("mode.batch", "Batch")}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      ) : null}

      <form
        noValidate
        onSubmit={(event) => {
          if (mode === "batch" && !isEditMode) {
            event.preventDefault();
            return;
          }
          handleSubmit(event);
        }}
        className="space-y-4 md:space-y-6"
      >
        {pickersFailed && (
          <QueryError
            error={categoriesError}
            message={t("form.pickersFailed")}
            onRetry={() => void refetchCategories()}
          />
        )}
        {!isEditMode && (
          <ModelSelectCard
            models={models.data ?? []}
            selectedModelId={selectedModelId}
            onSelect={handleModelSelect}
            error={models.error}
            onRetry={() => void models.refetch()}
          />
        )}

        <BasicInfoSection
          form={form}
          fieldErrors={fieldErrors}
          equipmentCategories={equipmentCategories}
          categoryRequired={categoryRequired}
          showLabelCode={isEditMode || mode === "single"}
          onSet={set}
          onShowAddLocation={() => setShowAddLocation(true)}
          scanOpen={scanOpen}
          scanLoading={false}
          isCameraActive={isCameraActive}
          scannerError={scannerError}
          isTorchOn={isTorchOn}
          onToggleScan={() => {
            const next = !scanOpen;
            setScanOpen(next);
            if (next) restartCamera();
          }}
          onToggleTorch={toggleTorch}
          onRetryScan={restartCamera}
        />

        {isEditMode || mode === "single" ? (
          <EquipmentImageUpload
            imageFile={imageFile}
            currentImageUrl={currentImageUrl}
            deleteImageFlag={deleteImageFlag}
            onImageFileSet={setImageFile}
            onDeleteImageFlagSet={setDeleteImageFlag}
          />
        ) : null}

        <DynamicFieldsCard
          visibleFields={visibleFields}
          activeCategory={activeCategory}
          formDynamic={form.dynamic}
          onSetDynamic={setDynamic}
          handedOut={handedOut}
          errors={fieldErrors}
          t={t}
        />

        <PurchaseNotesSection form={form} onSet={set} />

        {!isEditMode && mode === "batch" ? (
          <>
            <BatchAddOutcome
              failure={bulkFailure}
              onDownloadLabels={downloadLabels}
              isDownloadingLabels={isDownloadingLabels}
              onDone={() => navigate("/equipment/assets", { replace: true })}
            />
            <BulkAddPanel
              assetName={form.name}
              onSubmit={handleBulkSubmit}
              onCancel={handleCancel}
              isSubmitting={isBulkSubmitting}
              retryEntries={bulkFailure?.retryEntries}
            />
          </>
        ) : (
          <div className="flex items-center justify-end gap-2 pb-8">
            <Button
              type="button"
              variant="outline"
              onClick={handleCancel}
              disabled={isSubmitting}
            >
              {t("common:form.cancel", "Cancel")}
            </Button>
            <Button
              saves
              type="submit"
              disabled={isSubmitting || pickersFailed}
            >
              {isSubmitting ? (
                <Loader2 size={16} className="animate-spin mr-2" />
              ) : (
                <Save size={16} className="mr-2" />
              )}
              {t("form.save", "Save Asset")}
            </Button>
          </div>
        )}
      </form>

      <QuickAddLocationModal
        isOpen={showAddLocation}
        onClose={() => setShowAddLocation(false)}
        onCreated={(id: string) => set("location_id", id)}
      />
    </div>
  );
}
