import { useState, type ReactNode } from "react";
import type { StorageLocation } from "@/types";
import { useCanWrite } from "@/hooks/useCanWrite";
import { NewLocationSheet } from "@/modules/shared/components/NewLocationSheet";

/**
 * The "new location" sheet behind a place picker's create door: prefilled with
 * the searched text, it hands the new place back to select. No door without
 * `locations:write`.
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
