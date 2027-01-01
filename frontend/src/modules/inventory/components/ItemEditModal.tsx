import { useCallback, useRef, useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle } from "lucide-react";
import { attachmentsApi } from "@/lib/api/attachments";
import { productTemplatesApi } from "@/lib/api/productTemplates";
import type { ProductTemplate } from "@/lib/api/productTemplates";
import LoadingSpinner from "@/components/LoadingSpinner";
import { toast } from "sonner";
import { extractApiError, isNotFoundError } from "@/lib/errors";
import { useConfirmDialog } from "@/hooks/useConfirmDialog";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import {
  StaleEditNotice,
  useEditConflict,
  type EditConflict,
  useIsHomeProfile,
} from "@/module-sdk";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { InlineQueryError, QueryError } from "@/components/ui/QueryResult";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { SheetActions, SheetFooter } from "@/components/ui/Sheet";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useHasPermission } from "@/hooks/useHasPermission";
import { ModalShell } from "@/components/ui/ModalShell";
import { FormSheetFooter } from "@/components/ui/FormSheetFooter";
import { ItemSheetHeader } from "./items/ItemSheetHeader";
import ProductFormContent from "./items/ProductFormContent";
import { ShelfLifeSection } from "./items/ShelfLifeSection";
import { StockThresholdSection } from "./items/StockThresholdSection";
import { ValuationSection } from "./items/ValuationSection";
import { DeleteReasonDialog } from "./DeleteReasonDialog";
import { isEquipmentRecord } from "@/modules/shared/lib/equipmentRecord";
import { Slot } from "@/components/Slot";
import {
  useItemForm,
  type ItemFormData,
} from "@/modules/inventory/hooks/useItemForm";
import { useItem } from "@/modules/inventory/hooks/useItems";
import { usePickedItemImage } from "@/modules/inventory/hooks/usePickedItemImage";
import { useLeaveGuard } from "@/modules/inventory/hooks/useLeaveGuard";
import { useSheetExtensions } from "@/modules/inventory/hooks/useSheetExtensions";
import { useFreeLabel } from "@/modules/inventory/hooks/useFreeLabel";
import { useScopedCategories } from "@/modules/shared/hooks/useCategories";
import {
  useUpdateItem,
  useDeleteItem,
} from "@/modules/inventory/hooks/useItemMutations";
import { centerInScrollBody } from "../utils/centerInScrollBody";

/** The product a record is a card of, read for the valuation section. */
/**
 * A picture changed since the sheet opened belongs to the photo's own endpoint and is
 * not written back by a rename.
 */
function withoutOpenedPicture(submission: Record<string, unknown>) {
  const { image_url: _opened, ...data } = submission;
  return data;
}

/**
 * The version a save names: the form follows refetches, keeping typed values, so the
 * newest is its own.
 */
function versionOf(item: { version?: number } | undefined) {
  return item?.version;
}

function useProductTemplate(templateId: string | null | undefined) {
  const [template, setTemplate] = useState<ProductTemplate | null>(null);
  const [isLoadingTemplate, setIsLoadingTemplate] = useState(false);
  useEffect(() => {
    if (templateId) {
      setIsLoadingTemplate(true);
      productTemplatesApi
        .get(templateId)
        .then(setTemplate)
        .catch(() => setTemplate(null))
        .finally(() => setIsLoadingTemplate(false));
    } else {
      setTemplate(null);
    }
  }, [templateId]);
  return { template, isLoadingTemplate };
}

/**
 * Why the save was refused, scrolled into view each time: `errors` is a new object even
 * when the sentence repeats.
 */
function SubmitError({
  errors,
  conflict,
}: {
  errors: Record<string, string>;
  conflict: EditConflict;
}) {
  const { t } = useTranslation("items");
  const banner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (banner.current) centerInScrollBody(banner.current);
  }, [errors, conflict.stale]);
  if (conflict.stale) {
    return (
      <div ref={banner}>
        <StaleEditNotice
          conflict={conflict}
          message={t("messages.changedMeanwhile")}
        />
      </div>
    );
  }
  if (!errors.submit) return null;
  return (
    <div
      ref={banner}
      role="alert"
      className="flex items-center gap-2 p-3 bg-red-50 text-on-danger dark:bg-red-500/10 rounded-xl text-sm italic"
    >
      <AlertCircle size={18} className="shrink-0" />
      <span>{errors.submit}</span>
    </div>
  );
}

/** Close and Save for a writer, Close alone for a reader. */
function ItemEditFooter({
  canWrite,
  isPending,
  onClose,
  onSubmit,
}: {
  canWrite: boolean;
  isPending: boolean;
  onClose: () => void;
  onSubmit: (event: React.FormEvent) => void;
}) {
  const { t } = useTranslation(["items", "common"]);
  if (canWrite) {
    return (
      <FormSheetFooter
        isPending={isPending}
        lineCount={0}
        cancelText={t("common:actions.cancel")}
        submitText={t("actions.save")}
        onCancel={onClose}
        onSubmit={onSubmit}
      />
    );
  }
  return (
    <SheetFooter>
      <SheetActions>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("common:actions.close")}
        </Button>
      </SheetActions>
    </SheetFooter>
  );
}

/** The small dialog standing in for the sheet when there is no product to edit. */
function SheetStandIn({
  labelledBy,
  label,
  onClose,
  children,
}: {
  labelledBy?: string;
  label?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <ModalShell
      open
      onClose={onClose}
      layout="centered"
      className="!animate-none"
    >
      <div
        className="bg-surface-card rounded-2xl shadow-lg max-w-md w-full p-6 text-center space-y-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={label}
      >
        {children}
      </div>
    </ModalShell>
  );
}

/** What the sheet says when the server answers that there is no such product. */
function ItemNotFound({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(["items", "common"]);
  return (
    <SheetStandIn labelledBy="item-not-found-title" onClose={onClose}>
      <div className="w-14 h-14 rounded-2xl bg-amber-50 flex items-center justify-center mx-auto">
        <AlertCircle size={28} className="text-amber-500" />
      </div>
      <h2
        id="item-not-found-title"
        className="text-base md:text-lg font-semibold text-on"
      >
        {t("items:itemNotFound", {
          defaultValue: "Item could not be loaded",
        })}
      </h2>
      <p className="text-sm text-on-secondary">
        {t("items:itemNotFoundDescription")}
      </p>
      <Button onClick={onClose} className="w-full">
        {t("common:actions.backToList")}
      </Button>
    </SheetStandIn>
  );
}

/**
 * In place of a product that was not read: only the server's own "not found" says it is
 * gone, any other failure offers a retry.
 */
function ItemUnavailable({
  error,
  onRetry,
  onClose,
}: {
  error: unknown;
  onRetry: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(["items", "common"]);
  if (isNotFoundError(error)) return <ItemNotFound onClose={onClose} />;
  return (
    <SheetStandIn label={t("items:detail.pageTitle")} onClose={onClose}>
      <QueryError error={error} onRetry={onRetry} />
      <Button variant="outline" onClick={onClose} className="w-full">
        {t("common:actions.close")}
      </Button>
    </SheetStandIn>
  );
}

interface ItemEditModalProps {
  itemId: string;
  onClose: () => void;
  /** Opened for the date: start with the expiry field in view, not the name. */
  openAtExpiry?: boolean;
}

export default function ItemEditModal({
  itemId,
  onClose,
  openAtExpiry = false,
}: ItemEditModalProps) {
  const { t } = useTranslation(["items", "categories", "common", "labels"]);

  // Without `items:write` the sheet is read-only, with no Save to 403. Delete is its
  // own key, as in the list.
  const canWrite = useCanWrite("items");
  const canDelete = useHasPermission("items:delete");
  const home = useIsHomeProfile();
  const { dialogState, closeDialog } = useConfirmDialog();
  const {
    freeLabel,
    isFreeing,
    confirmDialogProps: freeDialog,
  } = useFreeLabel();
  const [showDeleteReason, setShowDeleteReason] = useState(false);
  /** Where the reader asked to go, held while we ask about unsaved edits. */
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const modalRef = useFocusTrap(
    !dialogState.isOpen &&
      !showDeleteReason &&
      pendingLeave === null &&
      !freeDialog.open,
  );

  const {
    data: item,
    isPending: isItemPending,
    isError: isItemError,
    error: itemError,
    refetch: refetchItem,
  } = useItem(itemId);
  const conflict = useEditConflict(versionOf(item), refetchItem);

  const {
    preview: imagePreview,
    setPreview: setImagePreview,
    hasPicked,
    isBusy,
    pick: pickImage,
    store: storePickedImage,
  } = usePickedItemImage(itemId, item);

  const { template, isLoadingTemplate } = useProductTemplate(item?.template_id);

  // The list's category scope plus the record's own category, or the field would show a
  // placeholder over a value the save carries anyway.
  const {
    scoped: categories,
    error: categoriesError,
    refetch: refetchCategories,
  } = useScopedCategories(item?.category_id ?? null);
  // The item's own location is kept whatever owns it; otherwise only what may hold
  // stock, never a module's place. Moving between a module's locations belongs to its
  // screen.

  const updateItemMutation = useUpdateItem();

  const extensions = useSheetExtensions();

  const updateMutation = {
    mutate: (submission: Record<string, unknown>) =>
      updateItemMutation.mutate(
        conflict.named({ id: itemId, data: withoutOpenedPicture(submission) }),
        {
          onSuccess: async () => {
            await storePickedImage(
              t("items:messages.fileUploadFailed"),
              (message) => setErrors({ submit: message }),
              () => {
                toast.success(t("messages.updateSuccess"));
                onClose();
              },
            );
          },
          onError: conflict.onError((error: unknown) => {
            const fallback = t("messages.updateFailed");
            setErrors({ submit: extractApiError(error, fallback, fieldNames) });
          }),
        },
      ),
    isPending: isBusy(updateItemMutation.isPending),
  };

  const {
    formData,
    isDirty: formIsDirty,
    errors,
    setErrors,
    fieldDefinitions,
    fieldNames,
    handleInputChange,
    submit,
    selectedStorageType,
  } = useItemForm({
    initialData: item as unknown as Partial<ItemFormData>,
    categories,
    onSubmit: (data) => {
      // A module's own values save first; one that refuses stops the save.
      extensions.runBeforeSubmit().then(
        () => updateMutation.mutate(data),
        (error: unknown) =>
          setErrors({
            submit: extractApiError(error, t("messages.updateFailed")),
          }),
      );
    },
    form: "item_edit",
  });

  const isDirty = [formIsDirty, hasPicked, extensions.dirty].some(Boolean);

  // Once, when the field first exists (with the record and category), so a reader who
  // has scrolled is not moved again.
  const broughtExpiry = useRef(false);
  useEffect(() => {
    if (!openAtExpiry || broughtExpiry.current) return;
    const field = modalRef.current?.querySelector(
      '[data-field-key="expiry_date"]',
    );
    if (!field) return;
    broughtExpiry.current = true;
    centerInScrollBody(field);
  }, [openAtExpiry, isItemPending, fieldDefinitions, modalRef]);

  const { requestLeave, requestClose } = useLeaveGuard(
    isDirty,
    onClose,
    // The setter takes a function as next state, so wrap the destination.
    useCallback((go: () => void) => setPendingLeave(() => go), []),
  );

  const handleFileSelect = async (fieldKey: string, file: File) => {
    try {
      const attachment = await attachmentsApi.upload(itemId, file);
      handleInputChange(fieldKey, `/uploads/${attachment.file_path}`, true);
      toast.success(t("items:messages.fileAttached"));
    } catch (error) {
      toast.error(extractApiError(error, t("items:messages.fileUploadFailed")));
    }
  };

  const handleImageSelect = async (file: File) => pickImage(file);

  const deleteItemMutation = useDeleteItem();
  const deleteMutation = {
    mutate: () => setShowDeleteReason(true),
    isPending: deleteItemMutation.isPending,
  };

  const handleDeleteWithReason = async (reason: string, notes: string) => {
    // Awaited: a refused delete keeps the reason dialog and its fields.
    await deleteItemMutation.mutateAsync({ itemId, reason, notes });
    toast.success(t("messages.deleteSuccess"));
    setShowDeleteReason(false);
    onClose();
  };

  // Pending, not loading: a read held back while offline has answered nothing yet.
  if (isItemPending) {
    return (
      <ModalShell open onClose={onClose} backdropOpacity={50} layout="centered">
        <div className="bg-surface-card rounded-xl p-8 shadow-md">
          <LoadingSpinner />
        </div>
      </ModalShell>
    );
  }

  // A failed re-read keeps the cached copy and unsaved work; only a sheet with no copy
  // gives way.
  if (!item) {
    return (
      <ItemUnavailable
        error={itemError}
        onRetry={() => void refetchItem()}
        onClose={onClose}
      />
    );
  }

  const sharedProduct = item.template?.organization_id === null;
  const moduleSections = (
    <>
      <ValuationSection
        template={template}
        isLoading={isLoadingTemplate}
        uomId={formData.uom?.id ?? formData.uom_id}
        uomSymbol={formData.uom?.symbol}
        hasTemplate={!!item.template_id}
      />

      <Slot
        name="item_edit_extra"
        data={{
          item,
          formData,
          handleInputChange,
          storageType: selectedStorageType,
          requestLeave,
          registerBeforeSubmit: extensions.registerBeforeSubmit,
          reportDirty: extensions.reportDirty,
        }}
      />
    </>
  );

  return (
    <ModalShell open onClose={requestClose} layout="bottom-sheet">
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-modal-title"
        className="flex max-h-[95dvh] w-full max-w-md sm:max-w-xl lg:max-w-2xl xl:max-w-3xl flex-col overflow-hidden bg-surface-card shadow-lg animate-in slide-in-from-bottom sm:slide-in-from-bottom-0 sm:zoom-in-95 duration-300 rounded-t-3xl sm:rounded-2xl sm:max-h-[90dvh]"
      >
        <ItemSheetHeader
          name={item.name}
          labelCode={item.label_code}
          canWrite={canWrite}
          onDelete={canDelete ? () => deleteMutation.mutate() : undefined}
          onFreeLabel={
            canWrite && item.label_code && !isFreeing
              ? () => void freeLabel(item.label_code!, item.name)
              : undefined
          }
          onClose={requestClose}
        />

        <div className="flex-1 overflow-y-auto">
          <form
            id="edit-item-form"
            onSubmit={submit}
            className="p-5 space-y-5 md:space-y-8"
          >
            <ReadOnlyNotice module="items" />

            <SubmitError errors={errors} conflict={conflict} />

            {isItemError && (
              <InlineQueryError
                error={itemError}
                message={t("common:errors.staleRecord")}
                onRetry={() => void refetchItem()}
              />
            )}

            {/* One fieldset, so any field added later is read-only too. */}
            <fieldset
              disabled={!canWrite}
              className="m-0 min-w-0 space-y-5 md:space-y-8 border-0 p-0"
            >
              <ProductFormContent
                formData={formData}
                onChange={handleInputChange}
                onFileSelect={handleFileSelect}
                onImageSelect={handleImageSelect}
                errors={errors}
                fieldDefinitions={fieldDefinitions}
                categories={categories}
                categoriesFailure={
                  !categories && categoriesError
                    ? { error: categoriesError, retry: refetchCategories }
                    : null
                }
                imagePreview={imagePreview}
                setImagePreview={setImagePreview}
                readOnly={!canWrite}
                // The stored quantity, which is what the server judges.
                unitLocked={Number(item.quantity) > 0}
                product={{ shared: sharedProduct, stored: item.template }}
                openMore={openAtExpiry}
                // Drawn by the home form only, behind its fold.
                moreExtra={moduleSections}
              />

              {!home && (
                <>
                  <StockThresholdSection
                    formData={formData}
                    onInputChange={handleInputChange}
                    sharedProduct={sharedProduct}
                  />

                  <ShelfLifeSection
                    formData={formData}
                    onInputChange={handleInputChange}
                    sharedProduct={sharedProduct}
                    expiryOffered={fieldDefinitions.some(
                      (f) => f.key === "expiry_date" && f.visible,
                    )}
                    stored={item.template}
                  />

                  {moduleSections}
                </>
              )}
            </fieldset>
          </form>
        </div>

        <ItemEditFooter
          canWrite={canWrite}
          isPending={updateMutation.isPending}
          onClose={requestClose}
          onSubmit={submit}
        />
      </div>

      <ConfirmDialog
        open={dialogState.isOpen}
        onCancel={closeDialog}
        onConfirm={dialogState.onConfirm}
        title={dialogState.title}
        message={dialogState.message}
        confirmLabel={dialogState.confirmText}
        cancelLabel={dialogState.cancelText}
        variant={dialogState.variant}
      />

      <ConfirmDialog
        open={pendingLeave !== null}
        variant="warning"
        title={t("items:unsaved.title")}
        message={t("items:unsaved.message")}
        confirmLabel={t("items:unsaved.discard")}
        onConfirm={() => {
          const go = pendingLeave;
          setPendingLeave(null);
          go?.();
        }}
        onCancel={() => setPendingLeave(null)}
      />

      <ConfirmDialog {...freeDialog} />

      <DeleteReasonDialog
        key={String(showDeleteReason)}
        open={showDeleteReason}
        itemName={item?.name ?? ""}
        itemId={itemId}
        isEquipment={item !== undefined && isEquipmentRecord(item)}
        onConfirm={handleDeleteWithReason}
        onCancel={() => setShowDeleteReason(false)}
      />
    </ModalShell>
  );
}
