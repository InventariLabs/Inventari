import { create } from "zustand";

/**
 * Which products' labels the print sheet is open for, if any. A bulk action's handler
 * gets identifiers and has no tree to render a sheet into, so it puts them here and the
 * sheet's host, mounted once in the shell, opens on them.
 */
interface ProductLabelRequestState {
  itemIds: string[] | null;
  open: (itemIds: string[]) => void;
  close: () => void;
}

export const useProductLabelRequest = create<ProductLabelRequestState>(
  (set) => ({
    itemIds: null,
    open: (itemIds) => set({ itemIds }),
    close: () => set({ itemIds: null }),
  }),
);
