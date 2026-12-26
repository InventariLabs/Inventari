import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { EyeOff } from "lucide-react";
import type { Item } from "@/types";
import LoadingSpinner from "@/components/LoadingSpinner";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { extractApiError } from "@/lib/errors";
import { QueryError, StaleRecordNotice } from "@/components/ui/QueryResult";
import { useRecordOnPhone } from "@/module-sdk";
import { useCountingHeader } from "../hooks/useCountingHeader";
import { useStockTakeCounting } from "../hooks/useStockTakeCounting";
import { useScanCounting } from "../hooks/useScanCounting";
import { usePhoneCounting } from "../hooks/usePhoneCounting";
import { countRows } from "../countRows";
import { countedPaths } from "../recordMarks";
import StockTakeReadOnlyView from "../components/StockTakeReadOnlyView";
import StockTakeScanAnswer from "../components/StockTakeScanAnswer";
import StockTakeScanChooser from "../components/StockTakeScanChooser";
import StockTakeProgress from "../components/StockTakeProgress";
import StockTakeSearchSection from "../components/StockTakeSearchSection";
import StockTakeOutsideItemsBar from "../components/StockTakeOutsideItemsBar";
import StockTakeFilters from "../components/StockTakeFilters";
import StockTakeHeldAtClose from "../components/StockTakeHeldAtClose";
import StockTakeItemsList from "../components/StockTakeItemsList";
import StockTakeShelfBar from "../components/StockTakeShelfBar";
import { useCanWrite } from "@/hooks/useCanWrite";

/** A failed request is not a deleted stock take: telling someone halfway
 * through counting a bay that their count does not exist reads as work lost. */
function StockTakeNotLoaded({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  const { t } = useTranslation(["stock_takes"]);
  if (!error)
    return (
      <RecordNotFound
        title={t("stock_takes:notFound")}
        backTo="/inventory/stock-takes"
      />
    );
  return (
    <QueryError
      error={error}
      title={t("stock_takes:errors.loadFailed")}
      message={extractApiError(error, t("stock_takes:errors.loadFailedHint"))}
      onRetry={onRetry}
      backTo="/inventory/stock-takes"
      backLabel={t("stock_takes:backToList")}
    />
  );
}

/** Blind mode hides the expected quantities: the counter is told why. */
function BlindModeNotice({ active }: { active: boolean }) {
  const { t } = useTranslation(["stock_takes"]);
  if (!active) return null;
  return (
    <div className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 rounded-lg px-3 py-2">
      <EyeOff size={16} className="shrink-0" />
      {t("stock_takes:blindModeActive")}
    </div>
  );
}

export default function StockTakeCountingPage() {
  const { t } = useTranslation(["stock_takes", "common"]);
  const { id } = useParams<{ id: string }>();
  const canWrite = useCanWrite("stock_takes");
  const {
    stockTake,
    isLoading,
    isNotFound,
    isError,
    error,
    refetch,
    searchQuery,
    setSearchQuery,
    showDiscrepancies,
    setShowDiscrepancies,
    isAddingNewItem,
    setIsAddingNewItem,
    newItemName,
    setNewItemName,
    newItemBarcode,
    setNewItemBarcode,
    newItemQuantity,
    setNewItemQuantity,
    newItemCategoryId,
    setNewItemCategoryId,
    newItemUomId,
    setNewItemUomId,
    createItemMutation,
    locationLevelFilter,
    setLocationLevelFilter,
    locationLevels,
    countedQuantities,
    notes,
    handleNoteChange,
    reasons,
    saveErrors,
    handleReasonChange,
    triedToSave,
    countMutation,
    completeMutation,
    handleQuantityChange,
    handleQuantityStep,
    handleAddItem,
    handleAddNewItem,
    handleSaveItem,
    answerHeld,
    startSave,
    isUncounted,
    countOneMore,
    shelfCounting,
    handleRequestRecount,
    handleComplete,
    handleCancel,
    handleDelete,
    getItemById,
    getStockTakeItem,
    hasDiscrepancy,
    getDiscrepancyType,
    isUnsaved,
    allItemIds,
    outsideItems,
    countedCount,
    surplusCount,
    totalCount,
    rowCount,
    progress,
    discrepanciesCount,
    unsavedCount,
    confirmDialogProps,
    searchHere,
    searchElsewhere,
    searchNote,
  } = useStockTakeCounting(id);

  const [lastCountedId, setLastCountedId] = useState("");
  const onPhone = useRecordOnPhone();
  const lines = stockTake?.items ?? [];
  const inProgress = stockTake?.status === "in_progress";
  const { shelf } = shelfCounting;
  const { countPath, countedPlace } = countedPaths(stockTake, shelf);
  const [levelSheetOpen, setLevelSheetOpen] = useState(false);
  const { visibleIds, twinOf } = countRows(t, {
    allItemIds,
    showDiscrepancies,
    locationLevelFilter,
    shelfId: shelf?.id ?? null,
    getItemById,
    getStockTakeItem,
    hasDiscrepancy,
  });
  const phoneCounting = usePhoneCounting({
    enabled: onPhone && canWrite && inProgress,
    visibleIds,
    isUncounted,
    isUnsaved,
    onSave: startSave,
  });
  /** On a phone a row that was found is the row that is open. A filter that
   * hides it would leave the answer to a scan off the screen. */
  const openOnPhone = (itemId: string, focus: boolean) => {
    if (!onPhone) return;
    if (!visibleIds.includes(itemId)) {
      setShowDiscrepancies(false);
      setLocationLevelFilter("");
    }
    phoneCounting.open(itemId, focus);
  };
  const hasSaveErrors = Object.keys(saveErrors).length > 0;

  // choosing a fuzzy search hit must not silently add +1 to the
  // wrong product — it scrolls to the card and highlights it; only an
  // exact barcode match adds the quantity immediately.
  // The scroll-and-highlight timers are owned by this page: both ids live in
  // a ref and unmount takes them back — "touches only DOM" is not a safety
  // reason, because after a test-environment teardown `document` disappears
  // exactly like `window`.
  const scrollTimersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      for (const id of scrollTimersRef.current) clearTimeout(id);
      scrollTimersRef.current = [];
    };
  }, []);

  const scrollToItemCard = useCallback((itemId: string) => {
    for (const id of scrollTimersRef.current) clearTimeout(id);
    scrollTimersRef.current = [];
    const scrollTimer = window.setTimeout(() => {
      const card = document.querySelector(
        `[data-item-id="${CSS.escape(itemId)}"]`,
      );
      if (!card) return;
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      card.classList.add("stock-take-card-highlight");
      const highlightTimer = window.setTimeout(
        () => card.classList.remove("stock-take-card-highlight"),
        1500,
      );
      scrollTimersRef.current.push(highlightTimer);
    }, 100);
    scrollTimersRef.current.push(scrollTimer);
  }, []);

  const handleSearchSelect = (item: Item) => {
    const isListed = lines.some((line) => line.item_id === item.id);
    const exactBarcode =
      Boolean(item.barcode) && item.barcode!.trim() === searchQuery.trim();
    // A product not on the stock take list has no card to scroll
    // to — the search result is the only path to register an existing
    // product as a surplus, so add it. Listed items only scroll and
    // highlight; only an exact barcode match adjusts the quantity.
    if (!isListed || exactBarcode) {
      handleAddItem(item);
      setLastCountedId(item.id);
    } else {
      setSearchQuery("");
    }
    openOnPhone(item.id, true);
    scrollToItemCard(item.id);
  };

  // A scan is a count: the row it names gets one more and is saved, and the
  // card is brought into view so the reader sees the number move.
  const scanCounting = useScanCounting({
    lines,
    outsideItemIds: outsideItems.map((item) => item.id),
    onCount: (itemId) => {
      countOneMore(itemId);
      setLastCountedId(itemId);
      setSearchQuery("");
      openOnPhone(itemId, false);
      scrollToItemCard(itemId);
    },
    onMiss: setSearchQuery,
    countedLocations: stockTake?.counted_locations ?? [],
    shelf,
    onShelf: shelfCounting.setShelf,
    onShelfOutside: shelfCounting.refuseShelfOutside,
    onFoundOnShelf: (itemId, shelf) => {
      setLastCountedId(itemId);
      openOnPhone(itemId, false);
      shelfCounting.countFoundOnShelf(itemId, shelf);
    },
  });

  const scanAnswer = (itemId: string) => (
    <StockTakeScanAnswer
      item={itemId ? getItemById(itemId) : undefined}
      quantity={countedQuantities[itemId]}
      saveError={saveErrors[itemId]}
      shelfPath={shelf?.path}
    />
  );

  useCountingHeader({
    stockTake,
    countPath,
    canWrite,
    isCompleting: completeMutation.isPending,
    hasSaveErrors,
    locationLevelFilter,
    hasLocationLevels: locationLevels.length > 0,
    onAddProduct: setIsAddingNewItem,
    onOpenLevels: setLevelSheetOpen,
    onCancel: handleCancel,
    onComplete: handleComplete,
    onDelete: handleDelete,
  });

  if (isLoading) return <LoadingSpinner />;

  if (!stockTake)
    return (
      <StockTakeNotLoaded
        error={isError && !isNotFound ? error : null}
        onRetry={refetch}
      />
    );

  // Counting is writing. The list this page is opened from asks first, so an
  // account without the right never sees the way in — but the address is one
  // anybody can type, so the counting screen itself refuses such an account.
  if (!canWrite) {
    return (
      <>
        <StaleRecordNotice className="mb-4" error={error} onRetry={refetch} />
        <StockTakeReadOnlyView
          stockTakeId={stockTake.id}
          completed={stockTake.status === "completed"}
          countedCount={countedCount}
          totalCount={totalCount}
          progress={progress}
          discrepanciesCount={discrepanciesCount}
        />
      </>
    );
  }

  const shelfOnTop = !onPhone || shelf !== null;
  const shelfBar = inProgress && (
    <StockTakeShelfBar
      counting={shelfCounting}
      closedLocations={stockTake.closed_locations}
    />
  );

  return (
    <div className="space-y-4">
      <StaleRecordNotice error={error} onRetry={refetch} />
      <BlindModeNotice active={Boolean(stockTake.blind_mode)} />

      <StockTakeProgress
        phone={onPhone}
        countedCount={countedCount}
        totalCount={totalCount}
        progress={progress}
        discrepanciesCount={discrepanciesCount}
        unsavedCount={unsavedCount}
        surplusCount={surplusCount}
      />

      {shelfOnTop && shelfBar}

      <StockTakeSearchSection
        phone={onPhone}
        status={stockTake.status}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchHere={searchHere}
        searchElsewhere={searchElsewhere}
        lines={lines}
        twinOf={twinOf}
        searchNote={searchNote}
        onSubmitCode={(code) => void scanCounting.countByCode(code)}
        progress={t("stock_takes:progress.countedOf", {
          counted: countedCount,
          total: totalCount,
        })}
        scanAnswer={(lastCountedId || shelf) && scanAnswer(lastCountedId)}
        isAddingNewItem={isAddingNewItem}
        onToggleAddNewItem={() => setIsAddingNewItem(!isAddingNewItem)}
        newItemName={newItemName}
        onNewItemNameChange={setNewItemName}
        newItemBarcode={newItemBarcode}
        onNewItemBarcodeChange={setNewItemBarcode}
        newItemQuantity={newItemQuantity}
        onNewItemQuantityChange={setNewItemQuantity}
        newItemCategoryId={newItemCategoryId}
        onNewItemCategoryIdChange={setNewItemCategoryId}
        newItemUomId={newItemUomId}
        onNewItemUomIdChange={setNewItemUomId}
        createPending={createItemMutation.isPending}
        createError={createItemMutation.error}
        onAddItem={handleSearchSelect}
        onCreateNewItem={() =>
          handleAddNewItem({
            name: newItemName,
            barcode: newItemBarcode,
            quantity: newItemQuantity,
            categoryId: newItemCategoryId || undefined,
            uomId: newItemUomId || undefined,
          })
        }
      />

      {inProgress && (
        <StockTakeOutsideItemsBar
          items={outsideItems}
          folded={onPhone}
          onAdd={(item) => {
            handleAddItem(item);
            openOnPhone(item.id, true);
          }}
        />
      )}

      <StockTakeFilters
        phone={onPhone}
        levelSheetOpen={levelSheetOpen}
        onLevelSheetClose={() => setLevelSheetOpen(false)}
        showDiscrepancies={showDiscrepancies}
        onShowAll={() => setShowDiscrepancies(false)}
        onShowDiscrepancies={() => setShowDiscrepancies(true)}
        totalCount={rowCount}
        discrepanciesCount={discrepanciesCount}
        surplusCount={surplusCount}
        locationLevels={locationLevels}
        locationLevelFilter={locationLevelFilter}
        onLocationLevelFilterChange={setLocationLevelFilter}
      />

      <StockTakeItemsList
        allItemIds={allItemIds}
        showDiscrepancies={showDiscrepancies}
        countedQuantities={countedQuantities}
        notes={notes}
        reasons={reasons}
        saveErrors={saveErrors}
        triedToSave={triedToSave}
        reasonRequired={stockTake.tolerance_percent != null}
        stockTakeStatus={stockTake.status}
        blindMode={Boolean(stockTake.blind_mode)}
        isUpdatePending={countMutation.isPending}
        locationLevelFilter={locationLevelFilter}
        shelfId={shelf?.id ?? null}
        countedPlace={countedPlace}
        getItemById={getItemById}
        getStockTakeItem={getStockTakeItem}
        hasDiscrepancy={hasDiscrepancy}
        getDiscrepancyType={getDiscrepancyType}
        isUnsaved={isUnsaved}
        onNoteChange={handleNoteChange}
        onReasonChange={handleReasonChange}
        onQuantityChange={handleQuantityChange}
        onQuantityStep={handleQuantityStep}
        onSave={handleSaveItem}
        onAnswerHeld={answerHeld}
        onRequestRecount={handleRequestRecount}
        phone={onPhone ? phoneCounting : undefined}
      />

      {/* A phone says it under the rows it would otherwise push down. */}
      {!shelfOnTop && shelfBar}

      <StockTakeScanChooser
        rows={scanCounting.choices}
        getItemById={getItemById}
        twinOf={twinOf}
        blindMode={Boolean(stockTake.blind_mode)}
        onChoose={scanCounting.choose}
        onClose={scanCounting.dismissChoices}
      />

      <ConfirmDialog {...confirmDialogProps} />
      <StockTakeHeldAtClose counting={shelfCounting} lines={lines} />
    </div>
  );
}
