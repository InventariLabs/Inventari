import { useAppMutation } from "@/lib/api/mutationFactory";
import {
  itemsApi,
  type LabelMatchMode,
  type LocationSlash,
} from "@/lib/api/items";
import type { ImportProgress } from "@/components/import/types";
import { productTemplatesApi } from "@/lib/api/productTemplates";
import type { ItemCreate, ItemUpdate, ItemBulkUpdate } from "@/types";
import { invalidation } from "@/lib/api/invalidation";
import { queryKeys } from "@/hooks/queries/keys";

export function useCreateItem() {
  return useAppMutation(
    (data: ItemCreate) => itemsApi.create(data),
    (qc) => {
      invalidation.items(qc);
    },
  );
}

/** Folds one product into another. */
export function useMergeProducts() {
  return useAppMutation(
    ({ keptId, mergedId }: { keptId: string; mergedId: string }) =>
      productTemplatesApi.merge(keptId, mergedId),
    // Any module's list may name the product that is gone.
    (qc) => {
      void qc.invalidateQueries();
    },
  );
}

/** Marks a pack as opened; the server proposes the date it now keeps to. */
export function useOpenPackage() {
  return useAppMutation(
    (itemId: string) => itemsApi.openPartly(itemId, {}),
    (qc) => {
      invalidation.items(qc);
    },
  );
}

export function useUpdateItem() {
  return useAppMutation(
    ({
      id,
      data,
      version,
    }: {
      id: string;
      data: Record<string, unknown>;
      /** The copy the edit was made on; a newer one refuses it (409). */
      version?: number;
    }) => itemsApi.update(id, data as ItemUpdate, version),
    (qc, _result, { id }) => {
      qc.invalidateQueries({ queryKey: queryKeys.items.detail(id) });
      invalidation.items(qc);
    },
  );
}

export function useDeleteItem() {
  return useAppMutation(
    ({
      itemId,
      reason,
      notes,
    }: {
      itemId: string;
      reason?: string;
      notes?: string;
    }) => itemsApi.delete(itemId, reason, notes),
    (qc) => {
      invalidation.items(qc);
      qc.invalidateQueries({ queryKey: queryKeys.items.archived });
    },
  );
}

/** One row a batch delete could not remove, with the server's refusal. */
export interface ItemDeleteFailure {
  itemId: string;
  error: unknown;
}

interface ItemDeleteResult {
  deletedIds: string[];
  failures: ItemDeleteFailure[];
}

/**
 * Deletes a selection one record at a time (the endpoint takes one id), keeping each
 * refusal with its row; caches refresh once.
 */
export function useDeleteItems() {
  return useAppMutation(
    async ({
      itemIds,
      reason,
      notes,
    }: {
      itemIds: string[];
      reason?: string;
      notes?: string;
    }): Promise<ItemDeleteResult> => {
      const results = await Promise.allSettled(
        itemIds.map((itemId) => itemsApi.delete(itemId, reason, notes)),
      );
      const deletedIds: string[] = [];
      const failures: ItemDeleteFailure[] = [];
      results.forEach((result, index) => {
        const itemId = itemIds[index];
        if (result.status === "fulfilled") deletedIds.push(itemId);
        else failures.push({ itemId, error: result.reason });
      });
      return { deletedIds, failures };
    },
    (qc) => {
      invalidation.items(qc);
    },
  );
}

export function useConsumeItem() {
  return useAppMutation(
    ({
      itemId,
      quantity = 1,
      reason = "USED",
      notes,
      uomId,
    }: {
      itemId: string;
      quantity?: number;
      reason?: string;
      notes?: string;
      /** The unit `quantity` is in, where it is not the record's own. */
      uomId?: string;
    }) => itemsApi.consume(itemId, quantity, reason, notes, uomId),
    (qc) => {
      invalidation.items(qc);
      invalidation.storages(qc);
    },
  );
}

export function useDiscardItem() {
  return useAppMutation(
    ({
      itemId,
      quantity = 1,
      reason = "DISPOSED",
      notes,
      uomId,
    }: {
      itemId: string;
      quantity?: number;
      reason?: string;
      notes?: string;
      /** The unit `quantity` is in, where it is not the record's own. */
      uomId?: string;
    }) => itemsApi.discard(itemId, quantity, reason, notes, uomId),
    (qc) => {
      invalidation.items(qc);
      invalidation.storages(qc);
    },
  );
}

export function useMoveItem() {
  return useAppMutation(
    ({
      itemId,
      storageLocationId,
      expiryDate,
    }: {
      itemId: string;
      storageLocationId: string;
      /** The record's new date, when the move changes it. */
      expiryDate?: string;
    }) => itemsApi.move(itemId, storageLocationId, undefined, expiryDate),
    (qc, _result, { itemId }) => {
      // Also the detail query: the item screen reads it, and invalidating only lists
      // left a moved record showing its old place.
      qc.invalidateQueries({ queryKey: queryKeys.items.detail(itemId) });
      invalidation.items(qc);
      invalidation.storages(qc);
    },
  );
}

/** Adds `quantity` units to a record (the step, not the figure it ends at). */
export function useAddItemQuantity() {
  return useAppMutation(
    ({ itemId, quantity }: { itemId: string; quantity: number }) =>
      itemsApi.addQuantity(itemId, quantity),
    (qc, _result, { itemId }) => {
      qc.invalidateQueries({ queryKey: queryKeys.items.detail(itemId) });
      invalidation.items(qc);
      invalidation.storages(qc);
    },
  );
}

export function useBulkUpdateItems() {
  return useAppMutation(
    (data: ItemBulkUpdate) => itemsApi.bulkUpdate(data),
    (qc) => {
      invalidation.items(qc);
    },
  );
}

export function useRestoreItem() {
  return useAppMutation(
    (itemId: string) => itemsApi.restore(itemId),
    (qc) => {
      invalidation.items(qc);
      qc.invalidateQueries({ queryKey: queryKeys.items.archived });
    },
  );
}

export function usePurgeItem() {
  return useAppMutation(
    ({ itemId, reason }: { itemId: string; reason?: string }) =>
      itemsApi.purge(itemId, reason),
    (qc) => {
      invalidation.items(qc);
      qc.invalidateQueries({ queryKey: queryKeys.items.archived });
    },
  );
}

export function useImportItems() {
  return useAppMutation(
    ({
      file,
      mapping,
      createLocations = true,
      createCategories = true,
      onLabelMatch = "overwrite",
      locationSlash = "path",
      countAsOne = false,
      onProgress,
    }: {
      file: File;
      mapping: unknown;
      createLocations?: boolean;
      createCategories?: boolean;
      onLabelMatch?: LabelMatchMode;
      locationSlash?: LocationSlash;
      countAsOne?: boolean;
      onProgress?: (progress: ImportProgress) => void;
    }) =>
      itemsApi.importItems(
        file,
        mapping,
        createLocations,
        createCategories,
        onLabelMatch,
        onProgress,
        { locationSlash, countAsOne },
      ),
    (qc, result) => {
      invalidation.items(qc);
      // An import can create missing categories; new locations refresh with products.
      if (result.created_categories.length > 0) invalidation.categories(qc);
    },
  );
}

/**
 * Imports a Grocy database: founds locations, categories, suppliers and products, and
 * refreshes each list it added to.
 */
export function useImportGrocy() {
  return useAppMutation(
    ({
      file,
      categoryMatches = {},
      onProgress,
    }: {
      file: File;
      categoryMatches?: Record<string, string>;
      onProgress?: (progress: ImportProgress) => void;
    }) => itemsApi.importGrocy(file, categoryMatches, onProgress),
    (qc, result) => {
      invalidation.items(qc);
      if (result.created_categories.length > 0) invalidation.categories(qc);
      if (result.created_suppliers.length > 0) invalidation.partners(qc);
    },
  );
}

/** An internal code for the barcode field; nothing is saved until the form is. */
export function useGenerateProductCode() {
  return useAppMutation(
    () => productTemplatesApi.generateBarcode(),
    () => {},
  );
}
