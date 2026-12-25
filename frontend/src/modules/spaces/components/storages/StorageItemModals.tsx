import { TypedSlot } from "@/components/Slot";
import { ProductCard } from "@/modules/inventory/moduleApi";
import type { Item } from "@/types";

/** From this width the list keeps its columns readable beside the location
 * tree and the card together. */
const DOCK_FROM = "(min-width: 1536px)";

interface StorageItemModalsProps {
  editingItemId: string | null;
  setEditingItemId: (id: string | null) => void;
  openItem: Item | null;
  onCloseItem: () => void;
}

/**
 * What a product row opens on a location's page: the product's card, and the
 * edit form over it. A location's own editor is not one of them — its settings
 * live on the page beside the tree.
 */
export default function StorageItemModals({
  editingItemId,
  setEditingItemId,
  openItem,
  onCloseItem,
}: StorageItemModalsProps) {
  return (
    <>
      {openItem && (
        <ProductCard
          item={openItem}
          onClose={onCloseItem}
          onEdit={() => setEditingItemId(openItem.id)}
          dockFrom={DOCK_FROM}
        />
      )}

      {editingItemId && (
        <TypedSlot
          name="storage_item_edit_modal"
          data={{
            itemId: editingItemId,
            onClose: () => setEditingItemId(null),
          }}
        />
      )}
    </>
  );
}
