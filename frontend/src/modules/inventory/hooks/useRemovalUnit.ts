import { useState } from "react";
import { findUom, useUoms } from "@/modules/shared/hooks/useUoms";
import type { Item, Uom } from "@/types";
import { convertQuantity } from "./unitQuantity";

/**
 * The unit an amount leaving a record is said in: the record's own, or another
 * of its kind picked beside the field.
 */
export function useRemovalUnit(item: Item | null) {
  const { data: categories } = useUoms();
  // Nothing picked means the record's own.
  const [picked, setPicked] = useState<string | null>(null);
  const units =
    categories?.find((c) => c.uoms?.some((u) => u.id === item?.uom_id))?.uoms ??
    [];
  const record = findUom(categories, item?.uom_id);
  const other =
    picked && picked !== item?.uom_id ? findUom(categories, picked) : null;
  const restate = (quantity: number, from: Uom | null, to: Uom | null) =>
    other ? Number(convertQuantity(String(quantity), from, to)) : quantity;

  return {
    units,
    id: other?.id ?? item?.uom_id,
    symbol: (other ?? item?.uom)?.symbol,
    rounding: (other ?? item?.uom)?.rounding,
    /** The picked unit where it is not the record's own. */
    other,
    pick: setPicked,
    /** An amount of the record, said in the picked unit. */
    fromRecord: (quantity: number) => restate(quantity, record, other),
    /** An amount in the picked unit, as the record counts it. */
    toRecord: (quantity: number) => restate(quantity, other, record),
  };
}
