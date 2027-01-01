import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { StorageRequired } from "@/modules/shared/components/StorageRequired";
import { labelsApi } from "@/lib/api/labels";
import {
  hasHistoryToPop,
  useLocationOffer,
  useLocationsById,
} from "@/module-sdk";
import type { LabelScanView } from "@/types";
import type { ItemFormData } from "@/modules/inventory/hooks/useItemForm";
import {
  useScanUsePartially,
  useScanAddQuantity,
  useScanAddToShoppingList,
} from "@/modules/inventory/hooks/useScanActions";
import { useScanAddPack } from "@/modules/inventory/hooks/useScanAddPack";
import { useScanStockConsume } from "@/modules/inventory/hooks/useScanStockConsume";
import QuickAddModal from "@/modules/inventory/components/QuickAddModal";
import ProductCard from "@/modules/inventory/components/ProductCard";
import { withScannedFree } from "@/modules/inventory/lib/scannedStock";
import { useScanPickedRecord } from "@/modules/inventory/hooks/useScanPickedRecord";
import ArchivedItemSheet from "../components/ArchivedItemSheet";
import StockActionSheet from "../components/StockActionSheet";
import ItemEditModal from "../components/ItemEditModal";
import ScanCameraView, {
  type LookupFailure,
} from "../components/ScanCameraView";
import { LocationContentsSheet } from "@/modules/shared/components/LocationContentsSheet";
import { ProductDefinitionSheet } from "@/modules/shared/components/ProductDefinitionSheet";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import { useScanStore } from "@/store/scanStore";
import { useScanCamera } from "@/hooks/useScanCamera";
import { useCanAddProduct, useCanWrite } from "@/hooks/useCanWrite";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import {
  documentScanTarget,
  ELSEWHERE_KEY,
  scanSubject,
} from "@/lib/scan/scanSubject";
import { scanFailure, scanLookupError } from "@/lib/scan/toastScanError";
import {
  continuesTheForm,
  isForTheForm,
  scannedBatchOf,
  withBatchOf,
} from "../lib/scannedBatch";
import { lookupProductByBarcode } from "@/modules/shared/lib/productLookup";
import type { ProductTemplateLookupResult } from "@/modules/shared/lib/productLookup";
import type { TFunction } from "i18next";

/**
 * The refusal for a reader who may not create products. A code found only in history is
 * an archived product, which a bare refusal cannot tell from an unknown code.
 */
function readOnlyScanRefusal(
  data: LabelScanView,
  tScan: TFunction,
  tCommon: TFunction,
): string {
  return data.message_key === "scan:result.foundInHistory"
    ? tScan("scan:result.archivedReadOnly", {
        product: data.message_params?.product,
      })
    : tCommon("common:access.readOnly");
}

/**
 * The quick-add prefill for a catalogue match: the code is the barcode, the name is for
 * checking, the rest comes if the lookup has it.
 */
function prefillFromLookup(
  match: ProductTemplateLookupResult,
  code: string,
): Partial<ItemFormData> {
  return {
    name: match.name,
    brand: match.brand ?? "",
    description: match.description ?? "",
    image_url: match.image_url ?? undefined,
    uom_id: match.uom_id ?? undefined,
    sku: match.sku ?? "",
    barcode: code,
  };
}

/**
 * What a scanned location label opens: "what is on this shelf" first, with "use as scan
 * context" as an action. An archived place is named but not offered.
 */
function ScannedLocationSheet({
  data,
  onClose,
}: {
  data: LabelScanView | null;
  onClose: () => void;
}) {
  const { t } = useTranslation("scan");
  const { setStorageContext } = useScanStore();
  const canWrite = useCanWrite("items");
  const location = data?.location;
  if (!location) return null;
  const archived = location.archived === true;
  if (data?.action !== "set_storage_context" && !archived) return null;
  return (
    <LocationContentsSheet
      location={location}
      onClose={onClose}
      // The context is where scans record, so an account that records nothing gets
      // none.
      onUseAsContext={
        canWrite
          ? () => {
              setStorageContext({
                id: location.id,
                name: location.name,
                icon: location.icon || "📦",
                type_code: location.type_code,
              });
              toast.success(t("storageContextSet", { name: location.name }));
            }
          : undefined
      }
    />
  );
}

/** The definition of a product with no record, once the person asks to see it. */
function OpenedProduct({
  templateId,
  onClose,
}: {
  templateId: string | null;
  onClose: () => void;
}) {
  return templateId ? (
    <ProductDefinitionSheet templateId={templateId} onClose={onClose} />
  ) : null;
}

export default function ScanPage() {
  const { t: tScan } = useTranslation("scan");
  const { t: tCommon } = useTranslation("common");
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { storageContext, setStorageContext } = useScanStore();

  const [scannedLabelData, setScannedLabelData] =
    useState<LabelScanView | null>(null);
  const scannedBatch = useMemo(
    () => scannedBatchOf(scannedLabelData),
    [scannedLabelData],
  );
  const showReread = useCallback(
    (reread: LabelScanView) =>
      setScannedLabelData((scanned) => withBatchOf(scanned, reread)),
    [],
  );
  const partly = useScanUsePartially(scannedLabelData, showReread);
  const [lookupFailure, setLookupFailure] = useState<LookupFailure | null>(
    null,
  );
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  /**
   * Numbers the products the form is opened for: each gets a new form, so nothing typed
   * for one is saved under another's code.
   */
  const [formNumber, setFormNumber] = useState(0);
  /**
   * The latest scan taken while the form is open; earlier ones, or ones answered after
   * it closed, are dropped.
   */
  const formScan = useRef(0);
  /**
   * An unrecognized code opened in quick-add. Apart from `scannedLabelData`: no label
   * answered, so the form starts from the catalogue lookup.
   */
  const [unknownProduct, setUnknownProduct] = useState<{
    code: string;
    initialData?: Partial<ItemFormData>;
  } | null>(null);
  const [showQuickActions, setShowQuickActions] = useState(false);
  const [showArchivedInfo, setShowArchivedInfo] = useState(false);
  const [showStockActions, setShowStockActions] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  /** The product with no record whose definition stands over the stock window. */
  const [openProductId, setOpenProductId] = useState<string | null>(null);
  const [selectedStorageId, setSelectedStorageId] = useState<string>("");

  // Asks the same offer as the form's pickers and `StorageRequired` below, so banner
  // and warning never disagree on whether a location exists.
  const { total: offeredStorages } = useLocationOffer({ purpose: "stock" });
  const hasNoStorages = offeredStorages === 0;

  // The stored context can outlive its place. Look it up by id, archived included, not
  // through a stock picker: a module's own place is live and kept; only a gone or
  // archived one is dropped.
  const contextPlace = useLocationsById([storageContext?.id], {
    enabled: !!storageContext?.id,
  });
  const contextStillLive = (() => {
    if (!storageContext) return true;
    // While the check is pending or failed, keep the context: drop it only on an
    // answer.
    if (
      contextPlace.isLoading ||
      contextPlace.isPlaceholderData ||
      contextPlace.isError
    )
      return true;
    const place = contextPlace.byId.get(storageContext.id);
    return (
      !!place &&
      !(place.settings as { archived?: boolean } | null | undefined)?.archived
    );
  })();
  const activeStorageContext = contextStillLive ? storageContext : null;

  useEffect(() => {
    if (storageContext && !contextStillLive) {
      setStorageContext(null);
    }
  }, [storageContext, contextStillLive, setStorageContext]);

  // Reading a label is a GET needing only membership, so the scanner stays; only the
  // actions after it are gated. The shopping list is a second module with its own key.
  const canWrite = useCanWrite("items");
  const canAddProduct = useCanAddProduct();
  // An administrator passes every module key, enabled or not, while the API refuses a
  // disabled module.
  const shoppingListsEnabled =
    useEnabledModulesOptional().includes("shopping_lists");
  const canAddToShoppingList =
    useCanWrite("shopping_lists") && shoppingListsEnabled;

  const addQuantityMutation = useScanAddQuantity();
  const addToShoppingListMutation = useScanAddToShoppingList();
  // Stable ref for useCallback deps: the mutation object changes every render.
  const addToShoppingListMutateAsync = addToShoppingListMutation.mutateAsync;

  const handleLabelScanRef = useRef<(code: string) => Promise<void>>();

  const triggerSuccessFeedback = () => navigator.vibrate?.(100);

  const {
    scannerError,
    isCameraActive,
    setIsCameraActive,
    isTorchOn,
    restartCamera,
    resumeCamera,
    pauseCamera,
    toggleTorch,
  } = useScanCamera({
    onCodeScanned: (code: string) => handleLabelScanRef.current?.(code),
  });

  useEffect(() => {
    setSelectedStorageId(activeStorageContext?.id ?? "");
  }, [activeStorageContext]);

  useEffect(() => {
    const code = searchParams.get("code");
    if (code) {
      const timer = setTimeout(() => handleLabelScanRef.current?.(code), 100);
      return () => clearTimeout(timer);
    }
  }, [searchParams]);

  const openUnknownProduct = async (code: string) => {
    // The camera stops while the sheet is open and every exit resumes it. The card
    // stays until the lookup answers, keeping the code in sight.
    await pauseCamera();
    // An unknown code can still be added: the form opens with the code alone.
    const match = await lookupProductByBarcode(code).catch(() => null);
    setLookupFailure(null);
    setUnknownProduct({
      code,
      initialData: match ? prefillFromLookup(match, code) : undefined,
    });
  };

  const closeForm = () => {
    formScan.current += 1;
    setShowQuickAdd(false);
    setUnknownProduct(null);
    resumeCamera();
  };

  /**
   * Batch mode: a pack scanned with the form open. One the form cannot take is named
   * and the form stays as is.
   */
  const scanIntoForm = async (code: string) => {
    formScan.current += 1;
    const asked = formScan.current;
    let next: LabelScanView;
    try {
      next = await labelsApi.scan(code);
    } catch (error) {
      if (asked === formScan.current) {
        toast.error(scanLookupError(error, tScan("errorScanning"), tScan), {
          description: tScan("elsewhere.formKept"),
        });
      }
      return;
    }
    if (asked !== formScan.current) return;
    if (!isForTheForm(next)) {
      const { kind, name } = scanSubject(next, code);
      toast.error(tScan(ELSEWHERE_KEY[kind], { name }), {
        description: tScan("elsewhere.formKept"),
      });
      return;
    }
    triggerSuccessFeedback();
    if (unknownProduct || !continuesTheForm(scannedLabelData, next)) {
      setFormNumber((n) => n + 1);
    }
    setUnknownProduct(null);
    setScannedLabelData(next);
    setShowQuickAdd(true);
  };

  const handleLabelScan = async (code: string) => {
    if (!code) return;
    setLookupFailure(null);

    if (showQuickAdd || unknownProduct) {
      await scanIntoForm(code);
      return;
    }

    pack.close();
    await pauseCamera();
    triggerSuccessFeedback();

    try {
      const data = await labelsApi.scan(code);
      setScannedLabelData(data);

      if (data.action === "set_storage_context" && data.location) {
        // The location sheet renders from `scannedLabelData`.
      } else if (data.message_key === "scan:result.notInStock") {
        // A catalogued product with no stock opens as out of stock; a blank form would
        // read as a new one.
        setShowStockActions(true);
      } else if (data.action === "show_quick_add") {
        // A blank label can only create a record, so refuse before the form is filled.
        if (!canWrite) {
          toast.error(readOnlyScanRefusal(data, tScan, tCommon));
          resumeCamera();
          return;
        }
        // A blank label carries the context_tag it was generated with
        // (LabelGenerateModal), so asset labels open the equipment form and product
        // labels do not.
        if (data.context_tag === "equipment") {
          navigate("/equipment/add", {
            state: {
              labelCode: data.label_code,
              template: data.stock_summary?.template,
            },
          });
        } else {
          setShowQuickAdd(true);
        }
      } else if (data.action === "show_quick_actions") {
        setShowQuickActions(true);
      } else if (data.action === "show_archived_info") {
        // An archived place opens in the location sheet; the archived-item sheet is for
        // products.
        if (!data.location) setShowArchivedInfo(true);
      } else if (data.action === "show_stock_actions") {
        setShowStockActions(true);
      } else {
        // A printout opens its document; where is decided in one place for all scanning
        // screens.
        const documentTarget = documentScanTarget(data);
        if (documentTarget) navigate(documentTarget);
      }
    } catch (error) {
      // The API tells an unknown code from a label-format code with no label, so show
      // its message, on the page so it is not missed like a toast. A reader who may
      // add is offered that first, search beside it.
      setLookupFailure(
        scanFailure(
          error,
          code,
          tScan,
          navigate,
          canAddProduct
            ? (saveCode) => void openUnknownProduct(saveCode)
            : undefined,
        ),
      );
      resumeCamera();
    }
  };

  handleLabelScanRef.current = handleLabelScan;

  /**
   * Re-reads the label after a quantity change: the server redistributes reserved and
   * free across the hold's records, so a local patch would be stale. An empty label
   * closes the sheet; a product with no record stays, as it opened.
   */
  const refreshStockSheet = useCallback(async () => {
    if (!scannedLabelData) return;
    const data = await labelsApi.scan(scannedLabelData.label_code);
    if (
      data.message_key === "scan:result.notInStock" ||
      (data.action === "show_stock_actions" && data.stock_summary?.items.length)
    ) {
      showReread(data);
    } else {
      setShowStockActions(false);
      resumeCamera();
    }
  }, [scannedLabelData, showReread, resumeCamera]);

  const { consumeFrom: handleStockConsume, consumeDialog } =
    useScanStockConsume(scannedLabelData, refreshStockSheet);

  const pack = useScanAddPack(scannedLabelData, selectedStorageId, () => {
    // Shopping is put away pack after pack: back to the camera.
    setShowStockActions(false);
    resumeCamera();
  });

  const { picked, pick: pickRecord, drop: dropPicked } = useScanPickedRecord();

  /** The card or edit form opened from the stock window may have changed its list. */
  const rereadStockSheet = useCallback(() => {
    refreshStockSheet().catch((error: unknown) => {
      toast.error(extractApiError(error, tScan("errorScanning")));
    });
  }, [refreshStockSheet, tScan]);

  const handleStockAddOne = useCallback(
    async (itemId: string) => {
      try {
        const listed = scannedLabelData?.stock_summary?.items.some(
          (it) => it.id === itemId,
        );
        if (!listed) return;
        await addQuantityMutation.mutateAsync({ itemId, quantity: 1 });

        await refreshStockSheet();
      } catch (error) {
        toast.error(extractApiError(error, tScan("errorAdding")));
      }
    },
    [scannedLabelData, addQuantityMutation, refreshStockSheet, tScan],
  );

  const handleStockAdd = () => {
    if (pack.addsPack) {
      pack.open();
      return;
    }
    setShowStockActions(false);
    setShowQuickAdd(true);
  };

  const handleAddToShoppingList = useCallback(async () => {
    const template = scannedLabelData?.stock_summary?.template;
    if (!template) return;
    try {
      await addToShoppingListMutateAsync({
        templateName: template.name,
      });
      setShowStockActions(false);
      resumeCamera();
    } catch (error) {
      toast.error(extractApiError(error, tScan("errorAddToShoppingList")));
    }
  }, [scannedLabelData, addToShoppingListMutateAsync, resumeCamera, tScan]);

  return (
    <>
      {/* The scanner sits under the phone's module bar so the More sheet grows over
          it; at the app bar's layer it painted over the sheet. */}
      <div className="fixed inset-x-0 top-[var(--app-bar-height)] md:top-[calc(var(--app-bar-height)+var(--module-nav-height))] bottom-[calc(var(--mobile-nav-height)+env(safe-area-inset-bottom,0px))] md:bottom-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] z-[calc(var(--z-module-nav)-1)] lg:relative lg:inset-auto lg:z-auto flex flex-col lg:flex-1 lg:min-h-0 overflow-hidden lg:rounded-2xl lg:shadow-lg">
        {/* Above the camera view, not over it: its full-screen states paint over
            anything on top. */}
        {hasNoStorages && (
          <div className="shrink-0 bg-surface p-3">
            <StorageRequired variant="banner" purpose="stock" />
          </div>
        )}

        {/* Same slot: the reader learns before scanning that nothing can be
            recorded. */}
        {!canWrite && !hasNoStorages && (
          <div className="shrink-0 bg-surface p-3">
            <ReadOnlyNotice module="items" />
          </div>
        )}

        <ScanCameraView
          isCameraActive={isCameraActive}
          scannerError={scannerError}
          isTorchOn={isTorchOn}
          storageContext={activeStorageContext}
          onBack={() =>
            // Opened by address, redirect or fresh tab, the scanner is the first
            // history entry and popping it does nothing.
            hasHistoryToPop(location)
              ? navigate(-1)
              : navigate("/", { replace: true })
          }
          onStartCamera={() => setIsCameraActive(true)}
          onRestartCamera={restartCamera}
          onToggleTorch={toggleTorch}
          onClearStorageContext={() => setStorageContext(null)}
          onManualCode={handleLabelScan}
          lookupFailure={lookupFailure}
          onDismissLookupFailure={() => setLookupFailure(null)}
        />
      </div>

      {/* Sheets and dialogs render outside the scanner's layer, which is under the
          module bar: inside it, the bar would take taps on their Cancel and Save. */}
      {showQuickAdd && scannedLabelData && (
        <QuickAddModal
          key={formNumber}
          labelCode={scannedLabelData.label_code}
          initialStorageId={selectedStorageId}
          initialData={
            scannedLabelData.stock_summary?.template as Partial<ItemFormData>
          }
          scanned={scannedBatch}
          messageKey={scannedLabelData.message_key}
          onClose={closeForm}
          onSuccess={closeForm}
        />
      )}
      {unknownProduct && (
        <QuickAddModal
          labelCode={unknownProduct.code}
          initialStorageId={selectedStorageId}
          initialData={unknownProduct.initialData}
          onClose={closeForm}
          onSuccess={closeForm}
        />
      )}
      {showQuickActions && scannedLabelData?.item && (
        <ProductCard
          item={scannedLabelData.item!}
          onClose={() => {
            setShowQuickActions(false);
            resumeCamera();
          }}
          onEdit={() => {
            setEditingItemId(scannedLabelData.item!.id);
            setShowQuickActions(false);
            setShowEditModal(true);
          }}
        />
      )}
      {showEditModal && editingItemId && (
        <ItemEditModal
          itemId={editingItemId}
          onClose={() => {
            setShowEditModal(false);
            if (showStockActions) rereadStockSheet();
            else resumeCamera();
          }}
        />
      )}
      {showArchivedInfo && scannedLabelData?.item && (
        <ArchivedItemSheet
          canAddProduct={canAddProduct}
          item={scannedLabelData.item!}
          labelCode={scannedLabelData.label_code}
          onClose={() => {
            setShowArchivedInfo(false);
            resumeCamera();
          }}
          onReuse={() => {
            setShowArchivedInfo(false);
            setShowQuickAdd(true);
          }}
        />
      )}
      <ScannedLocationSheet
        data={scannedLabelData}
        onClose={() => {
          setScannedLabelData(null);
          resumeCamera();
        }}
      />
      {consumeDialog}
      {/* Hidden while editing: same tier, and this one, later in the page, would
          cover the form. */}
      {showStockActions && scannedLabelData && !showEditModal && (
        <StockActionSheet
          canWrite={canWrite}
          canAddProduct={canAddProduct}
          data={scannedLabelData}
          onClose={() => {
            setShowStockActions(false);
            resumeCamera();
          }}
          onConsume={handleStockConsume}
          onAddOne={handleStockAddOne}
          onUsePartially={partly}
          onAdd={handleStockAdd}
          addsPack={pack.addsPack}
          onAddToShoppingList={
            canAddToShoppingList ? handleAddToShoppingList : undefined
          }
          onOpenRecord={(itemId) => void pickRecord(itemId)}
          onOpenProduct={setOpenProductId}
        />
      )}
      {pack.form}
      <OpenedProduct
        templateId={openProductId}
        onClose={() => {
          setOpenProductId(null);
          rereadStockSheet();
        }}
      />
      {/* After the stock window, so the card stands over it. */}
      {picked && (
        <ProductCard
          item={withScannedFree(picked, scannedLabelData)}
          onClose={() => {
            dropPicked();
            rereadStockSheet();
          }}
          onEdit={() => {
            setEditingItemId(picked.id);
            dropPicked();
            setShowEditModal(true);
          }}
        />
      )}
    </>
  );
}
