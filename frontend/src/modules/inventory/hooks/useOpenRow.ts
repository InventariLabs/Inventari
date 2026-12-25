import { useState } from "react";
import type { Item } from "@/types";
import { rowKeyOf, type ListRow } from "@/modules/inventory/lib/packs";

/**
 * The row of a list whose product card is open, read from the list's own rows
 * so the card shows what the list shows. A record that leaves the list takes
 * its card with it, and coming back does not open it again.
 */
export function useOpenRow(rows: ListRow[] | undefined) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const openRow = rows?.find((row) => rowKeyOf(row) === openKey) ?? null;
  if (openKey !== null && rows !== undefined && openRow === null) {
    setOpenKey(null);
  }
  return {
    openRow,
    open: (item: Item) => setOpenKey(rowKeyOf(item)),
    close: () => setOpenKey(null),
  };
}
