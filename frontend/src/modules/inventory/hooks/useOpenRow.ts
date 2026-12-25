import { useState } from "react";
import type { Item } from "@/types";

/**
 * The row of a list whose product card is open, read from the list's own rows
 * so the card shows what the list shows. A record that leaves the list takes
 * its card with it, and coming back does not open it again.
 */
export function useOpenRow(rows: Item[] | undefined) {
  const [openId, setOpenId] = useState<string | null>(null);
  const openRow = rows?.find((row) => row.id === openId) ?? null;
  if (openId !== null && rows !== undefined && openRow === null) {
    setOpenId(null);
  }
  return {
    openRow,
    open: (item: Item) => setOpenId(item.id),
    close: () => setOpenId(null),
  };
}
