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
import { useScanPickedRecord } from "@/modules/inventory/hooks/useScanPickedRecord";
import ArchivedItemSheet from "../components/ArchivedItemSheet";
import StockActionSheet from "../components/StockActionSheet";
import ItemEditModal from "../components/ItemEditModal";
import ScanCameraView, {
  type LookupFailure,
} from "../components/ScanCameraView";
import { LocationContentsSheet } from "@/modules/shared/components/LocationContentsSheet";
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

/** What a reader who may not create products is told about a scan that would
 * open the form. A code found only in the history belongs to an archived
 * product, and the bare refusal cannot be told apart from an unknown code. */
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
 * What a code the catalogue knows, from a lookup that answered, looks like on
 * the quick-add form. The code itself is the product's barcode; the name is
 * what the reader checks before saving, and the rest is filled in when the
 * lookup carried it.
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
 * What a scanned location label opens. It answers "what is on this shelf"
 * first; making the place the scan context is one of the sheet's actions.
 *
 * An archived place is named, not offered: the answer carries its identity
 * and the sheet says it is archived, so nothing here needs a live place.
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
      // The context is where scans record to: nothing to offer an account
      // that records nothing.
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
  /** Counts the products the open form was started for: another one is another
   * form, so nothing typed for the first is saved under the second's code. */
  const [formNumber, setFormNumber] = useState(0);
  /** The latest scan taken while the form is open; an earlier one, or one
   * answered after the form closed, is dropped. */
  const formScan = useRef(0);
  /** A code nothing recognized, opened in the same quick-add sheet. Kept
   * apart from `scannedLabelData`: no label answered, so the form starts from
   * what the catalogue lookup knows about the code instead. */
  const [unknownProduct, setUnknownProduct] = useState<{
    code: string;
    initialData?: Partial<ItemFormData>;
  } | null>(null);
  const [showQuickActions, setShowQuickActions] = useState(false);
  const [showArchivedInfo, setShowArchivedInfo] = useState(false);
  const [showStockActions, setShowStockActions] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [selectedStorageId, setSelectedStorageId] = useState<string>("");

  // The scanner offers nothing itself, but it has to know whether this screen
  // has anywhere to record into — the same offer its pickers make (the
  // quick-add form it opens is a stock flow), and the same one
  // `StorageRequired` below reads, so the banner and the warning can never
  // disagree about whether an organization has a location.
  const { total: offeredStorages } = useLocationOffer({ purpose: "stock" });
  const hasNoStorages = offeredStorages === 0;

  // The memory outlives the place it names: a shelf archived or removed after
  // it was scanned is still stored on the device. Name the place itself —
  // archived ones included — rather than asking a stock picker: a module's
  // own place is a live place the quick-add form keeps, and only a place that
  // is gone or archived is dropped.
  const contextPlace = useLocationsById([storageContext?.id], {
    enabled: !!storageContext?.id,
  });
  const contextStillLive = (() => {
    if (!storageContext) return true;
    // While the check is on its way, or it failed, nothing is known against
    // the place; dropping the context is only for an answer that says so.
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

  // Reading a label is a GET that asks for nothing beyond membership, so the
  // scanner itself stays: "what is this thing" is a fair question for an
  // account that may not change anything. What goes is everything the sheets
  // offer afterwards. The shopping list is a second module with a second key,
  // so it is asked separately rather than folded into the first answer.
  const canWrite = useCanWrite("items");
  const canAddProduct = useCanAddProduct();
  // Permission alone is not enough: an administrator passes every module key,
  // enabled or not, while the API refuses a module the organization has off.
  const shoppingListsEnabled =
    useEnabledModulesOptional().includes("shopping_lists");
  const canAddToShoppingList =
    useCanWrite("shopping_lists") && shoppingListsEnabled;

  const addQuantityMutation = useScanAddQuantity();
  const addToShoppingListMutation = useScanAddToShoppingList();
  // Stable ref for useCallback deps — the mutation result object is
  // recreated every render.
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
    // The sheet is a scanner child like every other: the camera stops while it
    // is open, and each way out hands it back. The card stays up until the
    // lookup answers, so the reader keeps the code in sight meanwhile.
    await pauseCamera();
    // The form opens with the code alone when the lookup has nothing or
    // fails: an unknown code is still a product the reader may add.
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

  /** Batch mode: the next pack scanned with the form still open. What cannot
   * be added from the form is named, and the form stays as it was. */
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
        // A product the catalogue has and no shelf holds opens as that
        // product, out of stock. A blank form would read as a new one.
        setShowStockActions(true);
      } else if (data.action === "show_quick_add") {
        // A blank label has one use: creating the record it will name. There
        // is nothing to show a reader who may not create one, so the refusal
        // arrives here rather than after the form has been filled in.
        if (!canWrite) {
          toast.error(readOnlyScanRefusal(data, tScan, tCommon));
          resumeCamera();
          return;
        }
        // The label itself says what it is for. A blank label carries the
        // context_tag it was generated with (see LabelGenerateModal), so a
        // sheet printed as asset labels lands in the equipment form and a
        // sheet printed as product labels does not — no mode to set first.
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
        // An archived place answers with its location and opens below, in the
        // location sheet; the archived-item sheet is for a product.
        if (!data.location) setShowArchivedInfo(true);
      } else if (data.action === "show_stock_actions") {
        setShowStockActions(true);
      } else {
        // A scanned printout opens its document. Where it opens is
        // one decision, shared with every other scanning screen, so it is
        // never spelled out here.
        const documentTarget = documentScanTarget(data);
        if (documentTarget) navigate(documentTarget);
      }
    } catch (error) {
      // the API distinguishes an unrecognized code from a label-format
      // code with no label; surface its message instead of a generic one.
      // It stays on the page: a typed code that nothing matched is an answer
      // to read, not a notification to miss. A reader who may add products is
      // offered that first; the search stays beside it for a code the list
      // might still know.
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
   * Read the scanned label again after a quantity changed. The reserved and
   * free figures of a record depend on its siblings in the same hold, so the
   * server redistributes them; patching one number locally would leave the
   * rest of the row stale. A label with nothing left closes the sheet.
   */
  const refreshStockSheet = useCallback(async () => {
    if (!scannedLabelData) return;
    const data = await labelsApi.scan(scannedLabelData.label_code);
    if (
      data.action === "show_stock_actions" &&
      data.stock_summary?.items.length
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

  /** The card or the edit form opened from the stock window may have changed
   * what it lists. */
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
      {/* The scanner fills the screen between the app bar and the phone's
          module bar, so it belongs under that bar — the More sheet grows
          upward over the page area. At the app bar's layer it painted over the
          sheet and a tap on More looked like it did nothing. */}
      <div className="fixed inset-x-0 top-[var(--app-bar-height)] bottom-[calc(var(--mobile-nav-height)+env(safe-area-inset-bottom,0px))] md:bottom-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] z-[calc(var(--z-module-nav)-1)] lg:relative lg:inset-auto lg:z-auto flex flex-col lg:flex-1 lg:min-h-0 overflow-hidden lg:rounded-2xl lg:shadow-lg">
        {/* No storages warning banner. The notices stand above the camera
            view, not over it: its full-screen states paint over anything laid
            on top of them. */}
        {hasNoStorages && (
          <div className="shrink-0 bg-surface p-3">
            <StorageRequired variant="banner" purpose="stock" />
          </div>
        )}

        {/* Same slot, same reason: the reader has to learn before scanning that
            this screen will not let them record anything. */}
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
            // Opened by address, by a printed code's redirect or from a fresh
            // tab, the scanner is the first entry of its history and popping it
            // does nothing.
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

      {/* Sheets and dialogs render outside the scanner's layer. That layer
          sits under the phone's module bar so the More sheet grows over the
          page; a dialog left inside it is under the bar too, and the footer
          holding Cancel and Save takes the bar's tap instead. Out here their
          own layer is above the bar again. */}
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
      {/* Put aside for the edit form: both stand on one tier, and this one,
          later in the page, would cover it. */}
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
        />
      )}
      {pack.form}
      {/* After the stock window, so the card stands over it. */}
      {picked && (
        <ProductCard
          item={picked}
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
