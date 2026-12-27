import { useEffect } from "react";
import type { Item } from "@/types";

interface ColumnProbeProps {
  columnKey: string;
  useHasValues: (items: Item[]) => boolean | undefined;
  items: Item[];
  onResult: (key: string, hasValues: boolean) => void;
}

/**
 * Asks one module column whether the current page holds anything for it. A component,
 * not a call in the table, since the answer comes from a hook: one per contributor
 * keeps each module's hooks in a stable order.
 */
export function ColumnProbe({
  columnKey,
  useHasValues,
  items,
  onResult,
}: ColumnProbeProps) {
  const hasValues = useHasValues(items);

  useEffect(() => {
    if (hasValues !== undefined) onResult(columnKey, hasValues);
  }, [columnKey, hasValues, onResult]);

  return null;
}
