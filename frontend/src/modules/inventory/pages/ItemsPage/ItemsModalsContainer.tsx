import { Suspense } from "react";
import { lazyPart } from "@/module-sdk";
import { useSearchParams } from "react-router-dom";
import ItemEditModal from "@/modules/inventory/components/ItemEditModal";

// Importing is a desk task: its own chunk keeps the import dialog off the product list
// a phone downloads.
const ImportModal = lazyPart(
  () => import("@/modules/inventory/components/items/ImportModal"),
);
// Bulk edit is a desk task too, and the phone's list is on a screen budget.
const BulkEditModal = lazyPart(
  () => import("@/modules/inventory/components/items/BulkEditModal"),
);

interface ItemsModalsContainerProps {
  editingItemId: string | null;
  setEditingItemId: (id: string | null) => void;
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
