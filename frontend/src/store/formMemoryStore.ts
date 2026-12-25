import { create } from "zustand";
import { useScanStore } from "./scanStore";

/**
 * What one product form hands to the next: the shelf and the category, which
 * things put away in a row usually share.
 *
 * Nothing else is carried. The name, the weight, the expiry date and the rest
 * describe one product, and on the next record they would be data nobody typed.
 */
interface FormMemory {
  lastItem: {
    category_id?: string;
    location_id?: string;
  } | null;
  setLastItem: (data: RememberedItemInput) => void;
  clear: () => void;
}

/** The submitted payload, as far as this store is concerned. */
interface RememberedItemInput {
  category_id?: string | null;
  location_id?: string | null;
}

export const useFormMemoryStore = create<FormMemory>((set) => ({
  lastItem: null,
  setLastItem: (data) =>
    set({
      lastItem: {
        category_id: data.category_id ?? undefined,
        location_id: data.location_id ?? undefined,
      },
    }),
  clear: () => set({ lastItem: null }),
}));

// The same memory for the length of a tab, so it changes hands with the
// scanner's. Listening from here keeps this store out of the startup path: one
// nobody has loaded yet has nothing to forget.
useScanStore.subscribe((scan, before) => {
  if (scan.owner !== before.owner) useFormMemoryStore.getState().clear();
});
