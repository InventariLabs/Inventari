import { useState, type ReactNode } from "react";
import type { StorageLocation } from "@/types";
import { useCanWrite } from "@/hooks/useCanWrite";
import { NewLocationSheet } from "@/modules/shared/components/NewLocationSheet";

/**
 * The "new location" sheet a place picker opens from its create door.
 *
 * A picker offers the door with the text the reader was searching with; the
 * sheet opens with that name already in it, and hands back the place it made
 * so the picker can select it without leaving the screen. Opening the sheet
 * is a `locations:write` action, so a reader who may only look at places is
 * not offered a door that ends in a refusal.
 */
export function useNewLocationSheet(
  onCreated: (storage: StorageLocation) => void,
): {
  /** Open the sheet with what the reader typed into the picker, when allowed. */
  startCreate?: (query: string) => void;
  /** The sheet while it is open; mount it beside the picker. */
  sheet: ReactNode;
} {
  const canWrite = useCanWrite("locations");
  const [initialName, setInitialName] = useState<string | null>(null);
  return {
    startCreate: canWrite
      ? (query: string) => setInitialName(query)
      : undefined,
    sheet:
      initialName === null ? null : (
        <NewLocationSheet
          open
          initialName={initialName}
          onClose={() => setInitialName(null)}
          onCreated={onCreated}
        />
      ),
  };
}
