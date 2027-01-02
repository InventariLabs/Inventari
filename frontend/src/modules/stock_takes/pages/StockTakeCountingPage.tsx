import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { EyeOff } from "lucide-react";
import type { Item } from "@/types";
import LoadingSpinner from "@/components/LoadingSpinner";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { extractApiError } from "@/lib/errors";
import { foldHyphens } from "@/module-sdk";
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

/** A failed request is not a deleted count, which would read as work lost. */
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
    record,
    drafts,
    actions,
    search,
    adding,
    filters,
    totals,
    ending,
    shelfCounting,
  } = useStockTakeCounting(id);
  const { stockTake, isLoading, isNotFound, isError, error, refetch } = record;
  const {
    countedQuantities,
    saveErrors,
    allItemIds,
    itemById,
    lineByItemId,
    getItemById,
    getStockTakeItem,
    isUnsaved,
  } = drafts;
  const { searchQuery, setSearchQuery } = search;
  const { handleAddItem, isAddingNewItem, newItem } = adding;
  const {
    showDiscrepancies,
    setShowDiscrepancies,
    locationLevelFilter,
    setLocationLevelFilter,
    locationLevels,
  } = filters;
  const {
    countedCount,
    surplusCount,
    totalCount,
    progress,
    discrepanciesCount,
    outsideItems,
  } = totals;

  const [lastCountedId, setLastCountedId] = useState("");
  const onPhone = useRecordOnPhone();
  const lines = stockTake?.items ?? [];
  const inProgress = stockTake?.status === "in_progress";
  const { shelf } = shelfCounting;
  const { countPath, countedPlace } = countedPaths(stockTake, shelf);
  const [levelSheetOpen, setLevelSheetOpen] = useState(false);
  const shelfId = shelf?.id ?? null;
  // Ordered again only when what orders it changes, not at a keystroke.
  const rows = useMemo(
    () =>
      countRows(t, {
        allItemIds,
        showDiscrepancies,
        locationLevelFilter,
        shelfId,
        itemById,
        lineByItemId,
      }),
    [
      t,
      allItemIds,
      showDiscrepancies,
      locationLevelFilter,
      shelfId,
      itemById,
      lineByItemId,
    ],
  );
  const { visibleIds, twinOf } = rows;
  /** The row a scan or a search went to, which the list then has to draw. */
  const [soughtId, setSoughtId] = useState("");
  const phoneCounting = usePhoneCounting({
    enabled: onPhone && canWrite && inProgress,
    visibleIds,
    isUncounted: drafts.isUncounted,
    isUnsaved,
    onSave: actions.startSave,
  });
  /** On a phone the found row is opened, and unfiltered if hidden, so the scan is seen. */
  const openOnPhone = (itemId: string, focus: boolean) => {
    if (!onPhone) return;
    if (!visibleIds.includes(itemId)) {
      setShowDiscrepancies(false);
      setLocationLevelFilter("");
    }
    phoneCounting.open(itemId, focus);
  };
  const hasSaveErrors = Object.keys(saveErrors).length > 0;

  // A fuzzy search hit only scrolls and highlights; only an exact barcode adds.
  // Timers are cleared on unmount: after test teardown `document` is gone too.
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
    setSoughtId(itemId);
    const scrollTimer = window.setTimeout(() => {
      const card = document.querySelector(
        `[data-item-id="${CSS.escape(itemId)}"]`,
      );
      if (!card) return;
      // Jump to a far row: a windowed list measures the rows a smooth scroll
      // passes, and moving the page for them stops it half way.
      const far =
        Math.abs(card.getBoundingClientRect().top) > window.innerHeight;
      card.scrollIntoView({
        behavior: far ? "instant" : "smooth",
        block: "center",
      });
      card.classList.add("stock-take-card-highlight");
      const highlightTimer = window.setTimeout(
        () => card.classList.remove("stock-take-card-highlight"),
        1500,
      );
      scrollTimersRef.current.push(highlightTimer);
    }, 100);
    scrollTimersRef.current.push(scrollTimer);
  }, []);

  const showRow = (itemId: string) => {
    openOnPhone(itemId, true);
    scrollToItemCard(itemId);
  };

  const handleSearchSelect = (item: Item) => {
    if (search.searchElsewhere.some((hit) => hit.id === item.id)) {
      handleAddItem(item, {
        shelfId: shelf?.id,
        onListed: (listedId) => {
          setLastCountedId(listedId);
          showRow(listedId);
        },
      });
      return;
    }
    const isListed = lines.some((line) => line.item_id === item.id);
    const exactBarcode =
      Boolean(item.barcode) &&
      item.barcode!.trim() === foldHyphens(searchQuery.trim());
    // An unlisted product has no card, so picking it adds it as a surplus; listed
    // ones only scroll, unless an exact barcode.
    if (!isListed || exactBarcode) {
      handleAddItem(item);
      setLastCountedId(item.id);
    } else {
      setSearchQuery("");
    }
    showRow(item.id);
  };

  // A scan adds one to its row, saves it and scrolls it into view.
  const scanCounting = useScanCounting({
    lines,
    outsideItemIds: outsideItems.map((item) => item.id),
    onCount: (itemId) => {
      actions.countOneMore(itemId);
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
    isCompleting: ending.completeMutation.isPending,
    hasSaveErrors,
    locationLevelFilter,
    hasLocationLevels: locationLevels.length > 0,
    onAddProduct: adding.setIsAddingNewItem,
    onOpenLevels: setLevelSheetOpen,
    onCancel: ending.handleCancel,
    onComplete: ending.handleComplete,
    onDelete: ending.handleDelete,
  });

  if (isLoading) return <LoadingSpinner />;

  if (!stockTake)
    return (
      <StockTakeNotLoaded
        error={isError && !isNotFound ? error : null}
        onRetry={refetch}
      />
    );

  // The address can be typed, so the screen itself refuses accounts without
  // write.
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
        unsavedCount={totals.unsavedCount}
        surplusCount={surplusCount}
      />

      {shelfOnTop && shelfBar}

      <StockTakeSearchSection
        phone={onPhone}
        status={stockTake.status}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchHere={search.searchHere}
        searchElsewhere={search.searchElsewhere}
        lines={lines}
        twinOf={twinOf}
        searchNote={search.searchNote}
        onSubmitCode={(code) => void scanCounting.countByCode(code)}
        progress={t("stock_takes:progress.countedOf", {
          counted: countedCount,
          total: totalCount,
        })}
        scanAnswer={(lastCountedId || shelf) && scanAnswer(lastCountedId)}
        isAddingNewItem={isAddingNewItem}
        onToggleAddNewItem={() => adding.setIsAddingNewItem(!isAddingNewItem)}
        newItemName={newItem.newItemName}
        onNewItemNameChange={newItem.setNewItemName}
        newItemBarcode={newItem.newItemBarcode}
        onNewItemBarcodeChange={newItem.setNewItemBarcode}
        newItemQuantity={newItem.newItemQuantity}
        onNewItemQuantityChange={newItem.setNewItemQuantity}
        newItemCategoryId={newItem.newItemCategoryId}
        onNewItemCategoryIdChange={newItem.setNewItemCategoryId}
        newItemUomId={newItem.newItemUomId}
        onNewItemUomIdChange={newItem.setNewItemUomId}
        createPending={adding.createItemMutation.isPending}
        createError={adding.createItemMutation.error}
        onAddItem={handleSearchSelect}
        onCreateNewItem={() =>
          adding.handleAddNewItem({
            name: newItem.newItemName,
            barcode: newItem.newItemBarcode,
            quantity: newItem.newItemQuantity,
            categoryId: newItem.newItemCategoryId || undefined,
            uomId: newItem.newItemUomId || undefined,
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
        totalCount={totals.rowCount}
        discrepanciesCount={discrepanciesCount}
        surplusCount={surplusCount}
        locationLevels={locationLevels}
        locationLevelFilter={locationLevelFilter}
        onLocationLevelFilterChange={setLocationLevelFilter}
      />

      <StockTakeItemsList
        rows={rows}
        soughtId={soughtId}
        countedQuantities={countedQuantities}
        notes={drafts.notes}
        reasons={drafts.reasons}
        saveErrors={saveErrors}
        triedToSave={drafts.triedToSave}
        reasonRequired={stockTake.tolerance_percent != null}
        stockTakeStatus={stockTake.status}
        blindMode={Boolean(stockTake.blind_mode)}
        shelfId={shelfId}
        countedPlace={countedPlace}
        getItemById={getItemById}
        getStockTakeItem={getStockTakeItem}
        getDiscrepancyType={drafts.getDiscrepancyType}
        isUnsaved={isUnsaved}
        onNoteChange={actions.handleNoteChange}
        onReasonChange={actions.handleReasonChange}
        onQuantityChange={actions.handleQuantityChange}
        onQuantityStep={actions.handleQuantityStep}
        onSave={actions.handleSaveItem}
        onAnswerHeld={actions.answerHeld}
        onRequestRecount={actions.handleRequestRecount}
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

      <ConfirmDialog {...ending.confirmDialogProps} />
      <StockTakeHeldAtClose counting={shelfCounting} lines={lines} />
    </div>
  );
}
