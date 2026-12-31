import { useCallback, useRef, useState, type SetStateAction } from "react";
import type { ProductSearchResult } from "@/modules/warehouse/api/documents";
import type { PhoneGoods } from "@/modules/warehouse/components/receive/useScannedGoods";
import {
  dropRow,
  patchRow,
  withAnotherLot,
  withScannedProduct,
  type ReceiveDraftLine,
  type RowPatch,
  type ScannedLot,
} from "@/modules/warehouse/components/receive/receiveDraft";

/**
 * How rows get on the sheet and are typed into: the scan, the keyboard walk,
 * the edits. Enter on a count goes to the next row's, past the last to the scan
 * field; a scan focuses its row's count.
 *
 * Every function keeps its identity, so typing into a row redraws that row.
 */
export function useReceiptEntry(
  lines: ReceiveDraftLine[],
  setLines: (lines: SetStateAction<ReceiveDraftLine[]>) => void,
) {
  const scanRef = useRef<HTMLInputElement>(null);
  const [focusLineKey, setFocusLineKey] = useState<string | null>(null);
  const focusHandled = useCallback(() => setFocusLineKey(null), []);

  // A slow scan answer is laid over the latest rows, which may have changed
  // during the lookup.
  const latestLines = useRef(lines);
  latestLines.current = lines;

  const quantityEnter = useCallback((index: number) => {
    const next = latestLines.current[index + 1];
    if (next) setFocusLineKey(next.key);
    else scanRef.current?.focus();
  }, []);

  const addProduct = useCallback(
    (product: ProductSearchResult, lot?: ScannedLot, oneMore?: boolean) => {
      const result = withScannedProduct(
        latestLines.current,
        product,
        lot,
        oneMore,
      );
      latestLines.current = result.lines;
      setLines(result.lines);
      setFocusLineKey(result.focusKey);
      return result;
    },
    [setLines],
  );

  const addLot = useCallback(
    (key: string) => {
      const added = withAnotherLot(latestLines.current, key);
      setLines(added.lines);
      setFocusLineKey(added.focusKey);
    },
    [setLines],
  );

  const update = useCallback(
    (key: string, patch: RowPatch) =>
      setLines((current) => patchRow(current, key, patch)),
    [setLines],
  );
  const remove = useCallback(
    (key: string) => setLines((current) => dropRow(current, key)),
    [setLines],
  );

  // The phone's list of goods with no order takes the same rows.
  const goods: PhoneGoods = {
    lines,
    scanRef,
    onSelect: addProduct,
    onUpdate: update,
    onRemove: remove,
  };

  return {
    focusLineKey,
    setFocusLineKey,
    focusHandled,
    quantityEnter,
    addLot,
    goods,
  };
}
