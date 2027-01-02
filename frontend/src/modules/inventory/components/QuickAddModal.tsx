import { useId, useState } from "react";
import { X, Camera, Edit, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQuickAdd } from "@/modules/inventory/hooks/useQuickAdd";
import { missingProductFields } from "@/modules/inventory/hooks/submitUnit";
import { VisionTab } from "./quick-add/VisionTab";
import { ManualTab } from "./quick-add/ManualTab";
import { NoLocationsNotice } from "./quick-add/NoLocationsNotice";
import CategoryCreateModal from "./CategoryCreateModal";
import {
  AccessRefused,
  MissingFieldsNote,
  useIsHomeProfile,
} from "@/module-sdk";
import { Button } from "@/components/ui/Button";
import { Sheet, SheetActions, SheetFooter } from "@/components/ui/Sheet";
import type { Item } from "@/types";
import type { ItemFormData } from "@/modules/inventory/hooks/useItemForm";
import type { ScannedBatch } from "../lib/scannedBatch";
import LotDateQuestion from "@/modules/shared/components/LotDateQuestion";
import { UnitChoiceDialog } from "./UnitChoiceDialog";
import { AttachLabelToItemSheet } from "./AttachLabelToItemSheet";
import { useCanAddProduct } from "@/hooks/useCanWrite";
import { isLabelCode } from "@/lib/scan/scanSubject";

interface Props {
  labelCode?: string;
  initialStorageId?: string;
  initialData?: Partial<ItemFormData>;
  /** The lot and date the scanned code states. */
  scanned?: ScannedBatch;
  /**
   * The server's catalogue key for the scan's answer. New, history match and free label
   * are told apart by key, never the English sentence, which may be translated.
   */
  messageKey?: string | null;
  onClose: () => void;
  onSuccess: (newItem?: Item) => void;
}

export default function QuickAddModal({
  labelCode,
  initialStorageId,
  initialData,
  scanned,
  messageKey,
  onClose,
  onSuccess,
}: Props) {
  const { t } = useTranslation([
    "labels",
    "items",
    "common",
    "categories",
    "locations",
  ]);
  const {
    activeTab,
    setActiveTab,
    visionEnabled,
    formData,
    errors,
    fieldDefinitions,
    handleInputChange,
    submit,
    isAnalyzing,
    imagePreview,
    setImagePreview,
    handleVisionAI,
    noStorages,
    hasHiddenStorages,
    carriedOver,
    clearCarriedOver,
    categories,
    categoriesFailure,
    templateUnit,
    pendingUnitChoice,
    resolveUnitChoice,
    lotDateConflict,
    lotDateRefusal,
    answerLotDate,
    dismissLotDate,
    assignMutation,
    handleFileSelect,
    handleImageSelect,
  } = useQuickAdd({
    labelCode,
    initialStorageId,
    initialData,
    scanned,
    onSuccess: (newItem) => {
      onSuccess(newItem);
      onClose();
    },
  });

  const [showNewCategoryForm, setShowNewCategoryForm] = useState(false);
  const canAddProduct = useCanAddProduct();
  const [attaching, setAttaching] = useState(false);
  const missingId = useId();
  const home = useIsHomeProfile();
  // The camera tab shows none of the fields, so it names none.
  const missing =
    activeTab === "vision" ? [] : missingProductFields(formData, t, home);
  const isFromHistory = messageKey === "scan:result.foundInHistory";
  // A free pool label can name an existing product; a barcode is not a label to bind.
  const canAttachToExisting =
    Boolean(labelCode) && messageKey === "scan:result.labelReady";

  // A scanned barcode is shown in the header and saved, so the form does not ask again;
  // a pool label is not a product code, so the field stays.
  const formFields =
    labelCode && !isLabelCode(labelCode)
      ? fieldDefinitions.filter((f) => f.key !== "barcode")
      : fieldDefinitions;

  const handleManualSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    await submit(e);
  };

  return (
    <Sheet
      open
      onClose={onClose}
      maxWidth="6xl"
      zIndex="confirm"
      aria-label={t("quickAdd.title")}
    >
      <div className="p-5 border-b flex-shrink-0">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-base md:text-xl font-semibold text-on">
              {t("quickAdd.title")}
            </h3>
            {labelCode && (
              <p className="text-xs text-on-secondary flex items-center gap-1 mt-1">
                {/* Named neutrally: a label's short code or a product's barcode. */}
                {t("quickAdd.scannedCode")}:{" "}
                <span className="font-mono font-bold px-1.5 py-0.5 rounded text-on-primary bg-primary-50">
                  {labelCode}
                </span>
              </p>
            )}
          </div>
          <Button
            onClick={onClose}
            variant="ghost"
            size="icon"
            className="rounded-full text-on-muted"
            aria-label={t("common:actions.close")}
          >
            <X size={24} />
          </Button>
        </div>
      </div>

      {/* After the header, so the sheet's first focus lands on close, not here. */}
      {canAttachToExisting && (
        <div className="px-5 pt-3 flex-shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setAttaching(true)}
          >
            {t("labels:attachToItem.title")}
          </Button>
        </div>
      )}

      {!canAddProduct ? (
        <AccessRefused permission="locations:read" />
      ) : noStorages === true ? (
        <NoLocationsNotice hidden={hasHiddenStorages} />
      ) : (
        <>
          {/* Hidden when the product data is already known (re-adding from stock). */}
          {!initialData && visionEnabled && (
            <div className="px-5 pt-4 flex-shrink-0">
              <div className="flex bg-surface-raised p-1 rounded-xl">
                <Button
                  type="button"
                  onClick={() => setActiveTab("vision")}
                  variant="ghost"
                  aria-pressed={activeTab === "vision"}
                  size="contentSm"
                  className={`min-h-control-sm md:min-h-0 min-w-touch md:min-w-0 flex-1 font-semibold text-sm ${activeTab === "vision" ? "bg-surface-card text-on shadow-sm" : "text-on-secondary hover:text-on"}`}
                >
                  <Camera size={16} />
                  {t("quickAdd.tabVision")}
                </Button>
                <Button
                  type="button"
                  onClick={() => setActiveTab("manual")}
                  variant="ghost"
                  aria-pressed={activeTab === "manual"}
                  size="contentSm"
                  className={`min-h-control-sm md:min-h-0 min-w-touch md:min-w-0 flex-1 font-semibold text-sm ${activeTab === "manual" ? "bg-surface-card text-on shadow-sm" : "text-on-secondary hover:text-on"}`}
                >
                  <Edit size={16} />
                  {t("quickAdd.tabManual")}
                </Button>
              </div>
            </div>
          )}

          <div className="flex-1 min-h-0 p-5 overflow-y-auto custom-scrollbar">
            {activeTab === "vision" ? (
              <VisionTab
                onAnalyze={handleVisionAI}
                onEnterManually={() => setActiveTab("manual")}
                isAnalyzing={isAnalyzing}
              />
            ) : (
              <ManualTab
                formData={formData}
                onChange={handleInputChange}
                onFileSelect={handleFileSelect}
                onImageSelect={handleImageSelect}
                errors={errors}
                fieldDefinitions={formFields}
                handleSubmit={submit}
                isFromHistory={isFromHistory}
                categories={categories}
                categoriesFailure={categoriesFailure}
                onAddCategory={() => setShowNewCategoryForm(true)}
                imagePreview={imagePreview}
                setImagePreview={setImagePreview}
                carriedOver={carriedOver}
                onClearCarriedOver={clearCarriedOver}
                templateUnit={templateUnit}
              />
            )}
          </div>

          <SheetFooter>
            <MissingFieldsNote
              id={missingId}
              fields={missing}
              className="mb-2"
            />
            <SheetActions>
              <Button type="button" variant="outline" onClick={onClose}>
                {t("common:actions.cancel")}
              </Button>
              <Button
                saves
                onClick={handleManualSubmit}
                disabled={
                  activeTab === "vision" ||
                  assignMutation.isPending ||
                  missing.length > 0
                }
                aria-describedby={missing.length > 0 ? missingId : undefined}
              >
                {assignMutation.isPending ? (
                  <Loader2 size={20} className="animate-spin" />
                ) : (
                  t("quickAdd.submit")
                )}
              </Button>
            </SheetActions>
          </SheetFooter>
        </>
      )}

      {attaching && labelCode && (
        <AttachLabelToItemSheet
          labelCode={labelCode}
          onClose={() => setAttaching(false)}
          onAttached={onClose}
        />
      )}

      {showNewCategoryForm && (
        <CategoryCreateModal
          onClose={() => setShowNewCategoryForm(false)}
          onSuccess={(newCat) => {
            setShowNewCategoryForm(false);
            handleInputChange("category_id", newCat.id);
          }}
        />
      )}

      {pendingUnitChoice && (
        <UnitChoiceDialog
          choice={pendingUnitChoice}
          onResolve={resolveUnitChoice}
        />
      )}

      {lotDateConflict && (
        <LotDateQuestion
          product={lotDateConflict.product}
          lotName={lotDateConflict.lotName}
          known={lotDateConflict.known}
          stated={lotDateConflict.stated}
          zIndex="confirm"
          isLoading={assignMutation.isPending}
          serverError={lotDateRefusal}
          onChoose={answerLotDate}
          onCancel={dismissLotDate}
        />
      )}
    </Sheet>
  );
}
