import { useCallback, useEffect, useState } from "react";
import { PHONE_QUERY, useMediaQuery } from "@/module-sdk";

/**
 * The asset list's selection mode on a phone, where a row has no checkbox
 * until "Select" is pressed. It ends with Cancel, with a change of tab, and
 * whenever the last tick goes: by hand or because a bulk action is done.
 */
export function useAssetSelecting({
  listTab,
  selectedCount,
  clearSelection,
}: {
  listTab: string;
  selectedCount: number;
  /** Has to keep its identity between renders: the header is built from it. */
  clearSelection: () => void;
}) {
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [pressed, setPressed] = useState(false);
  const hasSelection = selectedCount > 0;
  // From the first tick on the selection itself carries the mode.
  useEffect(() => {
    setPressed(false);
  }, [listTab, hasSelection]);

  const start = useCallback(() => setPressed(true), []);
  const stop = useCallback(() => {
    setPressed(false);
    clearSelection();
  }, [clearSelection]);
  return {
    isPhone,
    selecting: isPhone && (pressed || hasSelection),
    start,
    stop,
  };
}
