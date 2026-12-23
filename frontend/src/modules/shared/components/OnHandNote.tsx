import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import { findFlatUom, useFlatUoms } from "@/modules/shared/hooks/useUoms";
import type { Item } from "@/types";

/** What the stock row a line was picked from holds, in that row's unit. */
export interface OnHand {
  quantity: number;
  uom_id: string | null;
  uom_symbol: string | null;
  /** The shelf the picked row stands on, when the hit named one. */
  location_name?: string | null;
  /** The same shelf by id: what the form compares with its source place. */
  location_id?: string | null;
  /** The batch or serial number, where the figure counts that one alone. */
  number?: string;
  /** The figure leaves out some of what the shelf holds of the product. */
  part?: boolean;
}

/** The figure a search hit carries; none for a hit from the catalogue. */
export function onHandOf(hit: {
  available_quantity?: number | string | null;
  uom_id?: string | null;
  uom_symbol?: string | null;
  location_name?: string | null;
  location_id?: string | null;
}): OnHand | undefined {
  if (hit.available_quantity == null) return undefined;
  return {
    quantity: Number(hit.available_quantity),
    uom_id: hit.uom_id ?? null,
    uom_symbol: hit.uom_symbol ?? null,
    ...(hit.location_name ? { location_name: hit.location_name } : {}),
    ...(hit.location_id ? { location_id: hit.location_id } : {}),
  };
}

/** The figure of a line that names a stock record itself. */
export function onHandOfRecord(
  item: Pick<Item, "quantity" | "uom_id" | "uom"> & {
    available_quantity?: number | string | null;
    location_name?: string | null;
    location_id?: string | null;
  },
): OnHand | undefined {
  return onHandOf({
    available_quantity: item.available_quantity ?? item.quantity,
    uom_id: item.uom_id,
    uom_symbol: item.uom?.symbol,
    location_name: item.location_name,
    location_id: item.location_id,
  });
}

/** A stock row as a search answers it, with what its shelf holds around it. */
type StockRow = Parameters<typeof onHandOf>[0] & {
  batch_number?: string | null;
  serial_number?: string | null;
  merged?: boolean | null;
  shelf_quantity?: number | string | null;
  lot_quantity?: number | string | null;
  batchless_quantity?: number | string | null;
  undated_quantity?: number | string | null;
};

/**
 * What a line built from a stock row may draw where its document pulls across
 * records, by the rules of its posting. The line takes the whole batch it
 * names. Without one a dispatch takes all of the product on the shelf; a
 * write-off does so only for a product code (``named`` false), and otherwise
 * keeps to the free undated stock behind a summed row or to the batchless
 * stock.
 */
export function onHandDrawn(
  hit: StockRow,
  { named, writeOff }: { named: boolean; writeOff: boolean },
): OnHand | undefined {
  const own = onHandOf(hit);
  if (!own) return undefined;
  const number = named ? hit.serial_number || hit.batch_number : undefined;
  if (number) {
    // A serial number names one unit, which is the row itself.
    const held = hit.serial_number ? undefined : hit.lot_quantity;
    return { ...own, quantity: Number(held ?? own.quantity), number };
  }
  const shelf = Number(hit.shelf_quantity ?? own.quantity);
  let quantity = shelf;
  if (writeOff && hit.merged)
    quantity = Number(hit.undated_quantity ?? own.quantity);
  else if (writeOff && named)
    quantity = Number(hit.batchless_quantity ?? own.quantity);
  return { ...own, quantity, ...(quantity < shelf ? { part: true } : {}) };
}

/** The note's sentence: about the place, the one record a line names, or the
 *  part of the place's stock it can take. */
function noteText(
  t: TFunction,
  {
    over,
    oneRecord,
    part,
  }: { over: boolean; oneRecord: boolean; part?: boolean },
  figure: { quantity: string; location?: string; number?: string },
) {
  if (oneRecord) {
    if (figure.location)
      return over
        ? t("common:onHand.overRecordAt", figure)
        : t("common:onHand.recordAt", figure);
    return over
      ? t("common:onHand.overRecord", figure)
      : t("common:onHand.record", figure);
  }
  if (figure.location && part)
    return over
      ? t("common:onHand.overPartAt", figure)
      : t("common:onHand.partAt", figure);
  if (figure.location && figure.number)
    return over
      ? t("common:onHand.overNumberAt", figure)
      : t("common:onHand.numberAt", figure);
  if (figure.location)
    return over
      ? t("common:onHand.overAt", figure)
      : t("common:onHand.inStockAt", figure);
  return over
    ? t("common:onHand.over", figure)
    : t("common:onHand.inStock", figure);
}

/**
 * How much the shelf holds, under a picked line, and a warning once the line
 * asks for more. It warns and does not block: the server decides at posting.
 */
export function OnHandNote({
  onHand,
  quantity,
  uomId,
  oneRecord = false,
}: {
  /** Nothing is drawn for a line with no figure. */
  onHand: OnHand | null | undefined;
  quantity: number;
  uomId: string | null | undefined;
  /** The line draws on the picked record alone, so the figure is the record's:
   *  the place may hold more of the product in other records. */
  oneRecord?: boolean;
}) {
  const { t } = useTranslation("common");
  const { data: uoms } = useFlatUoms();
  // In the row's unit; unknown when the two cannot be converted.
  if (!onHand) return null;
  const factorOf = (id: string) => Number(findFlatUom(uoms, id)?.factor);
  const ratio =
    !uomId || !onHand.uom_id || uomId === onHand.uom_id
      ? 1
      : factorOf(uomId) / factorOf(onHand.uom_id);
  const over = quantity * ratio - onHand.quantity > 1e-9;
  const stock = formatQuantityLocalized(t, onHand.quantity, onHand.uom_symbol);
  const location = onHand.location_name?.trim();
  const message = noteText(
    t,
    { over, oneRecord, part: onHand.part },
    { quantity: stock, location, number: onHand.number },
  );
  return (
    <span
      role={over ? "status" : undefined}
      className={cn(
        "block text-xs",
        over ? "font-medium text-on-warning" : "text-on-secondary",
      )}
    >
      {message}
    </span>
  );
}
