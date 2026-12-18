import { lazy, Suspense } from "react";
import type { Item } from "@/types";
import { useSearchParams } from "react-router-dom";
import ItemEditModal from "@/modules/inventory/components/ItemEditModal";

// Importing a file is a desk task, opened on request: its own chunk keeps the
// import dialog (file upload, column mapping, the move from Grocy) off the
// product list a phone downloads.
const ImportModal = lazy(
  () => import("@/modules/inventory/components/items/ImportModal"),
);
// Editing many selected products at once is a desk task too, and the list a
// phone opens is the one on a screen budget.
const BulkEditModal = lazy(
  () => import("@/modules/inventory/components/items/BulkEditModal"),
);
// Setting a low-stock level is an occasional step, asked for by name.
const ThresholdQuickSetSheet = lazy(
  () => import("@/modules/inventory/components/ThresholdQuickSetSheet"),
);

interface ItemsModalsContainerProps {
  editingItemId: string | null;
  setEditingItemId: (id: string | null) => void;
  thresholdItem: Item | null;
  setThresholdItem: (item: Item | null) => void;
  showBulkEdit: boolean;
  setShowBulkEdit: (show: boolean) => void;
  selectedItemIds: string[];
  /** The places those records stand in, for the price the bulk edit offers. */
  selectedLocationIds: string[];
  setSelectedItemIds: (ids: string[]) => void;
  showImportModal: boolean;
  setShowImportModal: (show: boolean) => void;
}

export default function ItemsModalsContainer({
  editingItemId,
  setEditingItemId,
  thresholdItem,
  setThresholdItem,
  showBulkEdit,
  setShowBulkEdit,
  selectedItemIds,
  selectedLocationIds,
  setSelectedItemIds,
  showImportModal,
  setShowImportModal,
}: ItemsModalsContainerProps) {
  const [searchParams] = useSearchParams();
  return (
    <>
      {editingItemId && (
        <ItemEditModal
          itemId={editingItemId}
          openAtExpiry={searchParams.get("at") === "expiry"}
          onClose={() => setEditingItemId(null)}
        />
      )}

      {thresholdItem && (
        <Suspense fallback={null}>
          <ThresholdQuickSetSheet
            item={thresholdItem}
            onClose={() => setThresholdItem(null)}
          />
        </Suspense>
      )}

      {showBulkEdit && (
        <Suspense fallback={null}>
          <BulkEditModal
            itemIds={selectedItemIds}
            locationIds={selectedLocationIds}
            onClose={() => setShowBulkEdit(false)}
            onSuccess={() => {
              setShowBulkEdit(false);
              setSelectedItemIds([]);
            }}
          />
        </Suspense>
      )}

      {showImportModal && (
        <Suspense fallback={null}>
          <ImportModal onClose={() => setShowImportModal(false)} />
        </Suspense>
      )}
    </>
  );
}
