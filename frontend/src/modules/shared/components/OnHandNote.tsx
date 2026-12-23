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

/** A stock record, or a total of records, as a search answers it. */
interface StockRow {
  name: string;
  product_template_id?: string | null;
  available_quantity?: number | string | null;
  uom_id?: string | null;
  uom_symbol?: string | null;
  location_name?: string | null;
  location_id?: string | null;
  batch_number?: string | null;
  serial_number?: string | null;
}

const numberOf = (row: StockRow) =>
  row.serial_number || row.batch_number || undefined;

/**
 * What a line may draw on where its document pulls across records: on the
 * picked row's shelf, all of the batch or serial number the row names, else
 * all of the product. A line that names no row (``named`` false) has neither.
 */
export function onHandAcross(
  hit: StockRow,
  rows: readonly StockRow[],
  named: boolean,
): OnHand | undefined {
  const own = onHandOf(hit);
  if (!own) return undefined;
  const number = named ? numberOf(hit) : undefined;
  const drawn = rows.filter(
    (row) =>
      row.product_template_id === hit.product_template_id &&
      // Goods with no product card are told apart by name.
      (hit.product_template_id != null || row.name === hit.name) &&
      (row.location_id ?? row.location_name) ===
        (hit.location_id ?? hit.location_name) &&
      (!number || numberOf(row) === number),
  );
  return {
    ...own,
    quantity: drawn.length
      ? drawn.reduce((sum, row) => sum + Number(row.available_quantity ?? 0), 0)
      : own.quantity,
    ...(number ? { number } : {}),
  };
}

/** The note's sentence: about the place, or about the one record a line names. */
function noteText(
  t: TFunction,
  { over, oneRecord }: { over: boolean; oneRecord: boolean },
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
    { over, oneRecord },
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
