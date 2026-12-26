import { useEffect } from "react";
import { markTopmostLayerAsks } from "@/components/ui/overlayStack";

/**
 * For a sheet or dialog that puts its own question before it closes: the
 * phone's back button then leaves the asking to it. `useDiscardGuard` does
 * this already.
 */
export function useAsksBeforeClosing(isDirty: boolean): void {
  useEffect(() => {
    if (isDirty) return markTopmostLayerAsks();
  }, [isDirty]);
}
