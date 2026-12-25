import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * What the last scans used, kept on the device because a batch-scan session
 * spans page reloads. There are two ways out: the carried-over notice in the
 * quick-add form clears it, and saving a product without a category clears the
 * remembered category.
 *
 * It belongs to one identity: `claimFor` forgets it when anyone else signs in
 * on this device.
 */

export interface StorageContext {
  id: string;
  name: string;
  icon: string;
  type_code?: string;
}

interface ScanState {
  /** Who the memory below belongs to; `null` for a memory of unknown origin. */
  owner: string | null;
  storageContext: StorageContext | null;
  lastStorageId: string | null;
  lastCategoryId: string | null;
  setStorageContext: (context: StorageContext | null) => void;
  clearStorageContext: () => void;
  setLastUsed: (storageId: string, categoryId?: string) => void;
  /** Forgets the remembered shelf and category. */
  clearLastUsed: () => void;
  /** Forgets everything remembered about where things were put. */
  clear: () => void;
  /** Hands the memory to whoever is signed in: theirs stays, anybody else's
   *  is forgotten. */
  claimFor: (owner: string) => void;
}

export const useScanStore = create<ScanState>()(
  persist(
    (set, get) => ({
      owner: null,
      storageContext: null,
      lastStorageId: null,
      lastCategoryId: null,
      setStorageContext: (storageContext) => set({ storageContext }),
      clearStorageContext: () => set({ storageContext: null }),
      // A save without a category means the product had none; carrying the
      // previous one forward would file the next product under it.
      setLastUsed: (storageId, categoryId) =>
        set({ lastStorageId: storageId, lastCategoryId: categoryId ?? null }),
      clearLastUsed: () => set({ lastStorageId: null, lastCategoryId: null }),
      clear: () =>
        set({
          storageContext: null,
          lastStorageId: null,
          lastCategoryId: null,
        }),
      claimFor: (owner) => {
        if (get().owner === owner) return;
        set({
          owner,
          storageContext: null,
          lastStorageId: null,
          lastCategoryId: null,
        });
      },
    }),
    {
      name: "inventari-scan",
    },
  ),
);
