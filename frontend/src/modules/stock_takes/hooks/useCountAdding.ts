import { useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { extractApiError, extractApiErrorField } from "@/lib/errors";
import { useCreateItem } from "@/modules/inventory/moduleApi";
import type { CountRecord } from "@/modules/stock_takes/hooks/useCountRecord";
import type { useAddStockTakeItem } from "@/modules/stock_takes/hooks/useStockTakes";
import type { StockTake } from "@/modules/stock_takes/types/stock-takes";
import type { Item } from "@/types";

/** The "new product" form's boxes. */
function useNewItemDraft() {
  const [newItemName, setNewItemName] = useState("");
  const [newItemBarcode, setNewItemBarcode] = useState("");
  const [newItemQuantity, setNewItemQuantity] = useState(1);
  const [newItemCategoryId, setNewItemCategoryId] = useState("");
  const [newItemUomId, setNewItemUomId] = useState("");
  return {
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
    /** Empty again once the product is created — category and unit stay. */
    reset: () => {
      setNewItemName("");
      setNewItemBarcode("");
      setNewItemQuantity(1);
    },
  };
}

/** A hit from outside the counted place. */
export interface FoundElsewhere {
  /** The shelf the counter stands at. */
  shelfId?: string;
  /** The row the count lists it on, which may name another record. */
  onListed: (itemId: string) => void;
}

interface Options {
  stockTake: StockTake | undefined;
  /** Read the count again, so a row the server opened can be shown. */
  refetch: () => Promise<unknown>;
  surplusMutation: ReturnType<typeof useAddStockTakeItem>;
  getStockTakeItem: CountRecord["getStockTakeItem"];
  addEmptyRow: (itemId: string) => void;
  dropUntouchedRow: (itemId: string) => void;
  /** One more on a row the count already lists. */
  addOne: (itemId: string, delta: number) => void;
  clearSearch: () => void;
}

/** Putting a product on the count: a found one, or one the catalogue lacks. */
export function useCountAdding({
  stockTake,
  refetch,
  surplusMutation,
  getStockTakeItem,
  addEmptyRow,
  dropUntouchedRow,
  addOne,
  clearSearch,
}: Options) {
  const { t } = useTranslation(["stock_takes"]);
  const [isAddingNewItem, setIsAddingNewItem] = useState(false);
  const newItem = useNewItemDraft();
  const createItemMutation = useCreateItem();

  // Goods kept elsewhere are listed under a record of the counted place, so
  // there is no row to draw until the server names it.
  const addFoundElsewhere = async (
    itemId: string,
    { shelfId, onListed }: FoundElsewhere,
  ) => {
    let listedId: string | null | undefined;
    try {
      const created = await surplusMutation.mutateAsync({ itemId, shelfId });
      listedId = created.item_id;
    } catch (error) {
      // Found before: the refusal names the row it is on.
      listedId = extractApiErrorField(error, "item_id");
      if (!listedId) {
        toast.error(extractApiError(error, t("errors.addItemFailed")));
        return;
      }
    }
    if (!listedId) return;
    await refetch();
    // Drawn now: outside a tap the row would come too late for a phone to put
    // the cursor in its box.
    flushSync(() => addEmptyRow(listedId));
    onListed(listedId);
  };

  const handleAddItem = (item: Item, elsewhere?: FoundElsewhere) => {
    if (!item.id) return;
    const existingItem = stockTake?.items?.find((i) => i.item_id === item.id);
    if (elsewhere) {
      void addFoundElsewhere(item.id, elsewhere);
    } else if (existingItem) {
      addOne(item.id, 1);
    } else {
      // A find joins with an empty box: a prefilled 1 would be a count nobody made.
      addEmptyRow(item.id);
      // Awaited: `mutate` drops its callbacks once the next product is picked.
      surplusMutation.mutateAsync({ itemId: item.id }).catch((error) => {
        // Another pick of it may have listed the line meanwhile.
        if (!getStockTakeItem(item.id)) dropUntouchedRow(item.id);
        toast.error(extractApiError(error, t("errors.addItemFailed")));
      });
    }
    clearSearch();
    setIsAddingNewItem(false);
  };

  const handleAddNewItem = (payload: {
    name: string;
    barcode: string;
    quantity: number;
    categoryId?: string;
    uomId?: string;
  }) => {
    // Create the product in the counted location, then add it as a surplus.
    if (!payload.name.trim() || !stockTake?.location_id) return;
    createItemMutation.mutate(
      {
        name: payload.name.trim(),
        barcode: payload.barcode.trim() || undefined,
        // Created empty: the surplus row holds the count and posts it at close. With
        // quantity, a cancelled count would leave stock, and the correction would have
        // no line.
        quantity: 0,
        category_id: payload.categoryId || undefined,
        uom_id: payload.uomId || undefined,
        // An explicit "no": no template to contradict.
        unit_confirmed_over_template: false,
        location_id: stockTake.location_id,
      },
      {
        onSuccess: (created) => {
          surplusMutation.mutate({
            itemId: created.id,
            quantity: payload.quantity,
          });
          clearSearch();
          setIsAddingNewItem(false);
          newItem.reset();
        },
      },
    );
  };

  return {
    isAddingNewItem,
    setIsAddingNewItem,
    newItem,
    createItemMutation,
    handleAddItem,
    handleAddNewItem,
  };
}
