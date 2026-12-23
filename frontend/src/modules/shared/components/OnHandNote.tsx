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

/** Whether a line draws on one record alone: every line of a document that
 *  does not split across records does, and on any other a line that names its
 *  batch or serial. */
export function drawsOneRecord(
  line: { batch_number?: string; serial_number?: string },
  everyLine = false,
): boolean {
  return everyLine || Boolean(line.batch_number || line.serial_number);
}

/** The note's sentence: about the place, or about the one record a line names. */
function noteText(
  t: TFunction,
  { over, oneRecord }: { over: boolean; oneRecord: boolean },
  figure: { quantity: string; location?: string },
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
    { quantity: stock, location },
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
