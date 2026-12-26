import { useRef, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { categoryLabel } from "@/lib/i18nHelpers";
import { ChevronRight, Search, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ScannerReadyHint } from "@/components/ui/ScannerReadyHint";
import {
  Sheet,
  SheetBody,
  SheetHeader,
  useCameraFillsScreen,
} from "@/module-sdk";
import {
  SCANNER_INPUT_ATTRIBUTE,
  useScannerInput,
} from "@/hooks/useScannerInput";
import { productCode, type Item } from "@/types";
import { useLocationsById } from "@/module-sdk";
import type { StockTakeItem } from "../types/stock-takes";
import { recordMarks, type Twin } from "../recordMarks";
import StockTakeAddItemForm from "./StockTakeAddItemForm";
import StockTakeScanCamera from "./StockTakeScanCamera";

interface Props {
  /** A phone joins the camera to the field and opens the new product's form
   * from the page's menu; the row being counted has the cursor, not the search. */
  phone?: boolean;
  status: string;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  /** Hits that belong to this count: on its list or in its place. */
  searchHere: Item[];
  /** Hits anywhere else in the organization. */
  searchElsewhere: Item[];
  /** The rows of this count: a hit on one of them is shown, not added. */
  lines: StockTakeItem[];
  /** The record numbers the list prints, by item. */
  twinOf: Map<string, Twin>;
  /** What the search of the current query came to, once it has answered. */
  searchNote: "failed" | "missed" | null;
  /** A code entered (Enter), read by a hardware scanner or by the camera. */
  onSubmitCode: (code: string) => void;
  /** What the last scan counted, and where the count stands: a phone's open
   * camera covers the rows and the bar that say it. */
  scanAnswer?: ReactNode;
  progress?: string;
  isAddingNewItem: boolean;
  onToggleAddNewItem: () => void;
  newItemName: string;
  onNewItemNameChange: (value: string) => void;
  newItemBarcode: string;
  onNewItemBarcodeChange: (value: string) => void;
  newItemQuantity: number;
  onNewItemQuantityChange: (value: number) => void;
  newItemCategoryId: string;
  onNewItemCategoryIdChange: (value: string) => void;
  newItemUomId: string;
  onNewItemUomIdChange: (value: string) => void;
  createPending: boolean;
  createError: unknown;
  onAddItem: (item: Item) => void;
  onCreateNewItem: () => void;
}

export default function StockTakeSearchSection({
  phone = false,
  status,
  searchQuery,
  onSearchChange,
  searchHere,
  searchElsewhere,
  lines,
  twinOf,
  searchNote,
  onSubmitCode,
  scanAnswer,
  progress,
  isAddingNewItem,
  onToggleAddNewItem,
  newItemName,
  onNewItemNameChange,
  newItemBarcode,
  onNewItemBarcodeChange,
  newItemQuantity,
  onNewItemQuantityChange,
  newItemCategoryId,
  onNewItemCategoryIdChange,
  newItemUomId,
  onNewItemUomIdChange,
  createPending,
  createError,
  onAddItem,
  onCreateNewItem,
}: Props) {
  const { t } = useTranslation(["stock_takes", "common"]);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [scanning, setScanning] = useState(false);
  const inCamera = useCameraFillsScreen() && scanning;

  const isCounting = status === "in_progress";

  useEffect(() => {
    if (isCounting && !phone) {
      searchInputRef.current?.focus();
    }
  }, [isCounting, phone]);

  // A scanner's code counts wherever the focus is — in the search box too,
  // which is where it usually is.
  useScannerInput(onSubmitCode, { enabled: isCounting });

  const { byId: places } = useLocationsById(
    [...searchHere, ...searchElsewhere].map((item) => item.location_id ?? ""),
  );

  if (!isCounting) return null;

  const renderHit = (item: Item) => {
    const code = productCode(item);
    const line = lines.find((row) => row.item_id === item.id);
    // Records of one product read alike by name and code: the place, batch,
    // expiry and record number tell them apart.
    const apart = [
      places.get(item.location_id ?? "")?.name,
      ...recordMarks(t, item, line, twinOf.get(item.id)),
    ].filter(Boolean);
    // A listed row is only scrolled to, unless the query is its exact code.
    const adds = !line || item.barcode?.trim() === searchQuery.trim();
    const Icon = adds ? Plus : ChevronRight;
    return (
      <Button
        size="content"
        key={item.id}
        variant="ghost"
        onClick={() => {
          onAddItem(item);
          // A listed row is brought into view on the page under the camera.
          if (inCamera && !adds) setScanning(false);
        }}
        className="w-full py-3 justify-between border-b last:border-b-0 hover:bg-surface active:bg-surface rounded-none active:scale-100"
      >
        <div className="min-w-0 text-left">
          <p className="font-medium">{item.name}</p>
          {apart.length > 0 && (
            <p className="text-sm text-on-secondary">{apart.join(" • ")}</p>
          )}
          <p className="text-sm text-on-secondary">
            {code && `${t("item.barcode")}: ${code}`}
            {item.category &&
              ` • ${categoryLabel(t, item.category.code, item.category.name)}`}
          </p>
        </div>
        <Icon size={18} className="text-primary-600" />
      </Button>
    );
  };

  const group = (id: string, label: string, items: Item[]) =>
    items.length > 0 && (
      <div role="group" aria-labelledby={id}>
        <p
          id={id}
          className="px-3 pt-2 pb-1 text-xs font-medium uppercase tracking-wide text-on-muted bg-surface"
        >
          {label}
        </p>
        {items.map(renderHit)}
      </div>
    );

  // Said in one place: under the field, or over the camera that covers it.
  const found = (
    <>
      {searchQuery.length >= 2 &&
        searchHere.length + searchElsewhere.length > 0 && (
          <div className="mt-2 border rounded-lg max-h-60 overflow-y-auto">
            {group("stock-take-search-here", t("search.here"), searchHere)}
            {group(
              "stock-take-search-elsewhere",
              t("search.elsewhere"),
              searchElsewhere,
            )}
          </div>
        )}
      {searchQuery.length >= 2 && searchNote === "missed" && (
        <p role="status" className="mt-2 text-sm text-on-secondary">
          {t("search.noMatch", { query: searchQuery.trim() })}
        </p>
      )}
      {searchQuery.length >= 2 && searchNote === "failed" && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {t("search.failed")}
        </p>
      )}
    </>
  );

  const field = (
    <Input
      data-search-field
      ref={searchInputRef}
      data-testid="stock-take-counting-input"
      type="text"
      className={phone ? "rounded-r-none" : undefined}
      value={searchQuery}
      onChange={(e) => onSearchChange(e.target.value)}
      onKeyDown={(e) => {
        // Enter counts what was typed, the way a scan does: a code names
        // the row and saves it; anything else stays here as a search.
        if (e.key === "Enter" && searchQuery.trim()) {
          e.preventDefault();
          onSubmitCode(searchQuery);
        }
      }}
      placeholder={t(phone ? "search.placeholderShort" : "search.placeholder")}
      aria-label={t("search.placeholder")}
      leftIcon={<Search size={20} className="text-on-muted" />}
      autoComplete="off"
      {...{ [SCANNER_INPUT_ATTRIBUTE]: "" }}
    />
  );
  const camera = (
    <StockTakeScanCamera
      open={scanning}
      onOpenChange={setScanning}
      onCode={onSubmitCode}
      status={progress}
      field={phone ? field : undefined}
    >
      {searchNote || searchQuery.length >= 2 ? found : scanAnswer}
    </StockTakeScanCamera>
  );
  const addNewButton = (
    <Button
      size="content"
      variant="ghost"
      onClick={onToggleAddNewItem}
      className="mt-2 px-0 text-primary-700 hover:underline hover:bg-transparent active:bg-transparent active:scale-100 min-h-touch md:min-h-0 min-w-touch md:min-w-0"
    >
      <Plus size={16} />
      {t("addNewItem")}
    </Button>
  );
  const addForm = (
    <StockTakeAddItemForm
      name={newItemName}
      barcode={newItemBarcode}
      quantity={newItemQuantity}
      categoryId={newItemCategoryId}
      uomId={newItemUomId}
      isPending={createPending}
      error={createError}
      onNameChange={onNewItemNameChange}
      onBarcodeChange={onNewItemBarcodeChange}
      onQuantityChange={onNewItemQuantityChange}
      onCategoryIdChange={onNewItemCategoryIdChange}
      onUomIdChange={onNewItemUomIdChange}
      onSubmit={onCreateNewItem}
    />
  );

  if (phone) {
    return (
      <div>
        {camera}
        {!inCamera && found}
        {/* A code nothing here carries is most often a product to add. */}
        {searchNote === "missed" && searchQuery.length >= 2 && addNewButton}
        <Sheet
          open={isAddingNewItem}
          onClose={onToggleAddNewItem}
          aria-label={t("addNewItem")}
        >
          <SheetHeader title={t("addNewItem")} onClose={onToggleAddNewItem} />
          <SheetBody className="p-5">{addForm}</SheetBody>
        </Sheet>
      </div>
    );
  }

  return (
    <div className="bg-surface-card rounded-xl p-4 border shadow-sm">
      <div>
        {field}
        <ScannerReadyHint className="mt-1.5" />
      </div>

      {!inCamera && found}
      {camera}
      {addNewButton}

      {isAddingNewItem && addForm}
    </div>
  );
}
