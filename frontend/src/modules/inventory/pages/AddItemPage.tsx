import { useEffect, useId, useState, useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Camera, Edit } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { SheetActions, SheetFooter } from "@/components/ui/Sheet";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { QueryError } from "@/components/ui/QueryResult";
import { useQuickAdd } from "@/modules/inventory/hooks/useQuickAdd";
import { missingProductFields } from "@/modules/inventory/hooks/submitUnit";
import { StorageRequired } from "@/modules/shared/components/StorageRequired";
import { NewLocationSheet } from "@/modules/shared/components/NewLocationSheet";
import { VisionTab } from "../components/quick-add/VisionTab";
import { ManualTab } from "../components/quick-add/ManualTab";
import { UnitChoiceDialog } from "../components/UnitChoiceDialog";
import CategoryCreateModal from "../components/CategoryCreateModal";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import {
  AccessRefused,
  MissingFieldsNote,
  useBackToScreen,
  useIsHomeProfile,
} from "@/module-sdk";
import { useCanAddProduct, useCanWrite } from "@/hooks/useCanWrite";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";

export default function AddItemPage() {
  const { t } = useTranslation(["items", "labels", "common"]);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("items");
  const canAddProduct = useCanAddProduct();
  const backToList = useBackToScreen("/inventory/items");

  const [showNewCategoryForm, setShowNewCategoryForm] = useState(false);
  // The search text of a "new location" request; `null` means the sheet is closed.
  const [newStorageName, setNewStorageName] = useState<string | null>(null);

  // Only what the screen was asked for. Memory from the scanner or last product is
  // `useQuickAdd`'s, which marks it on screen and checks the place exists; an asked-for
  // place is not checked.
  const initialStorageId = searchParams.get("location_id") || undefined;

  const contextTag = searchParams.get("context_tag") || undefined;

  const initialData = useMemo(() => {
    const name = searchParams.get("name");
    const barcode = searchParams.get("barcode");
    if (!name && !barcode) return undefined;
    return {
      name: name || "",
      barcode: barcode || "",
    };
  }, [searchParams]);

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
    carriedOver,
    clearCarriedOver,
    categories,
    categoriesFailure,
    assignMutation,
    handleFileSelect,
    handleImageSelect,
    isStoragesError,
    storagesError,
    refetchStorages,
    templateUnit,
    pendingUnitChoice,
    resolveUnitChoice,
  } = useQuickAdd({
    initialStorageId,
    initialData,
    contextTag,
    // Back from the list must not reopen the finished form, blank.
    onSuccess: backToList,
  });

  const missingId = useId();
  const home = useIsHomeProfile();
  // The camera tab shows no fields, so it names none as missing.
  const missing =
    activeTab === "vision" ? [] : missingProductFields(formData, t, home);

  useEffect(() => {
    setHeader({
      title: t("labels:quickAdd.title"),
      backTo: "/inventory/items",
    });
  }, [setHeader, t]);

  // The nav-leave guard is armed in `useQuickAdd`; registering here too would fight for
  // the guard's single slot.

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    await submit(e);
  };

  // The storage field's way out for an empty picker. Built here: StorageRequired
  // belongs to the spaces module, and this page is a composition root the boundary
  // baseline knows.
  const storageGate =
    noStorages === true ? (
      <StorageRequired
        variant="field"
        purpose="stock"
        onCreated={(storage) => handleInputChange("location_id", storage.id)}
      />
    ) : undefined;

  // The list hides the button without the right; a typed or old address is refused
  // before the form, so no work ends in a 403.
  if (!canWrite) {
    return (
      <div className="p-6 sm:max-w-6xl sm:mx-auto">
        <ReadOnlyNotice
          module="items"
          instead={{
            to: "/inventory/items",
            label: t("common:dashboard.products"),
          }}
        />
      </div>
    );
  }

  // Without the list of locations the form cannot be saved.
  if (!canAddProduct) return <AccessRefused permission="locations:read" />;

  // Flows with the shell, footer sticky: a height of "viewport minus N rem" guessed the
  // chrome wrong and put submit below the fold.
  return (
    <div className="flex flex-col bg-surface-card sm:max-w-6xl sm:mx-auto sm:my-4 sm:rounded-2xl sm:shadow-md animate-in fade-in slide-in-from-bottom duration-300">
      {/* The list failed: show the error rather than a required location with
          nothing to pick. A loaded empty list keeps the form, with the way out under
          the picker. */}
      {isStoragesError ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8">
          <QueryError error={storagesError} onRetry={refetchStorages} />
        </div>
      ) : (
        <>
          {/* Tabs only where the `vision` module can read a photo. */}
          {visionEnabled && (
            <div className="px-6 pt-5 flex-shrink-0">
              <Tabs
                defaultValue={activeTab}
                value={activeTab}
                onValueChange={(v) => setActiveTab(v as "vision" | "manual")}
                panels={false}
              >
                <TabsList className="w-full">
                  {/* The long label wraps on a narrow phone rather than scrolling. */}
                  <TabsTrigger
                    value="vision"
                    icon={<Camera size={16} />}
                    className="max-md:shrink max-md:whitespace-normal max-md:leading-tight max-md:[&>svg]:shrink-0"
                  >
                    {t("labels:quickAdd.tabVision")}
                  </TabsTrigger>
                  <TabsTrigger value="manual" icon={<Edit size={16} />}>
                    {t("labels:quickAdd.tabManual")}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
          )}

          <div className="flex-1 p-6">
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
                errors={errors}
                fieldDefinitions={fieldDefinitions}
                handleSubmit={handleSubmit}
                categories={categories}
                categoriesFailure={categoriesFailure}
                onAddCategory={() => setShowNewCategoryForm(true)}
                imagePreview={imagePreview}
                setImagePreview={setImagePreview}
                onImageSelect={handleImageSelect}
                carriedOver={carriedOver}
                onClearCarriedOver={clearCarriedOver}
                storageGate={storageGate}
                onAddStorage={setNewStorageName}
                templateUnit={templateUnit}
              />
            )}
          </div>

          {/* On a phone the footer sticks above the fixed bottom navigation, with
              short padding. */}
          <SheetFooter className="sticky bottom-[calc(var(--mobile-nav-height)+env(safe-area-inset-bottom,0px))] md:bottom-0 z-[var(--z-sticky)] pt-1.5 pb-1.5 md:pt-3 md:pb-3 sm:rounded-b-2xl">
            <MissingFieldsNote
              id={missingId}
              fields={missing}
              className="mb-2"
            />
            <SheetActions>
              {/* Cancel goes to the list, not `navigate(-1)`, which after an address
                  or another module would leave elsewhere. */}
              <Button
                variant="outline"
                onClick={() => navigate("/inventory/items", { replace: true })}
              >
                {t("common:actions.cancel")}
              </Button>
              <Button
                type="submit"
                form="quick-add-form"
                // Cancel gives way, or a long label ("Produkt hinzufügen") breaks in
                // two on a phone.
                className="whitespace-nowrap"
                disabled={
                  activeTab === "vision" ||
                  assignMutation.isPending ||
                  missing.length > 0
                }
                aria-describedby={missing.length > 0 ? missingId : undefined}
                isLoading={assignMutation.isPending}
              >
                {t("labels:quickAdd.submit")}
              </Button>
            </SheetActions>
          </SheetFooter>

          <NewLocationSheet
            open={newStorageName !== null}
            initialName={newStorageName ?? ""}
            onClose={() => setNewStorageName(null)}
            onCreated={(storage) =>
              handleInputChange("location_id", storage.id)
            }
          />

          {showNewCategoryForm && (
            <CategoryCreateModal
              onClose={() => setShowNewCategoryForm(false)}
              onSuccess={(newCat) => {
                setShowNewCategoryForm(false);
                handleInputChange("category_id", newCat.id);
              }}
            />
          )}

          {/* The unit question waits here too: the save is held until answered and
              nothing else here can ask. */}
          {pendingUnitChoice && (
            <UnitChoiceDialog
              choice={pendingUnitChoice}
              onResolve={resolveUnitChoice}
            />
          )}
        </>
      )}
    </div>
  );
}
