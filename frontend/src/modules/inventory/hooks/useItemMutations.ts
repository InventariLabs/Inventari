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
 * Deletes a whole selection one record at a time, as the endpoint takes one
 * id. Every refusal stays with its row, so the caller can name the rows that
 * did not go and keep only those in the selection. The caches refresh once
 * for the batch, not once per row.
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
      // The item screen reads the detail query under the ["items"] root,
      // not the lists —
      // a move that only invalidated lists left a consumed-to-zero position
      // reporting "Consumed (Virtual)" with the old instruction paragraph
      // after a successful move, until a manual reload.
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
      // A file that names categories the organization does not have founds
      // them on the way; the response says whether this import did. New
      // locations come with the products' own refresh.
      if (result.created_categories.length > 0) invalidation.categories(qc);
    },
  );
}

/** Moves a Grocy household in from its database file. The move founds
 *  locations, categories and suppliers as well as products, and refreshes
 *  each list it founded something in (locations come with the products). */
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

/** An internal code for the product form's barcode field; nothing to refresh,
 *  since nothing is saved until the form is. */
export function useGenerateProductCode() {
  return useAppMutation(
    () => productTemplatesApi.generateBarcode(),
    () => {},
  );
}
