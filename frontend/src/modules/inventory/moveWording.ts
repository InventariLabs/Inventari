/**
 * What a movement row says about its quantity and its source, read once for
 * every screen that lists the ledger.
 *
 * A pack counted in pieces is stored as a fraction when part of it is used:
 * the 30 g a recipe took from a 200 g pack is 0.15 of a piece. The product
 * list reads the pack in its own measure ("170 g of 200 g"), so the ledger
 * does too, or the two screens name one change in two units.
 */
import type { StockMoveRow } from "@/lib/api/stockMoves";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { archivedReasonLabel } from "@/modules/shared/lib/archiveReasons";
import type { TranslateFn } from "@/types/i18n";
import { formatDecimalQty } from "@/utils/formatters";
import { partialPackage } from "@/utils/partialPackage";

/** The quantity of a movement, in the measure the product list reads it in. */
export function moveQuantityText(t: TranslateFn, move: StockMoveRow): string {
  const size = Number(move.piece_measure);
  const part = partialPackage({
    quantity: move.quantity,
    uom: { category_name: move.uom_category_name },
    pieceMeasure:
      size > 0 && move.piece_measure_unit
        ? { value: size, symbol: move.piece_measure_unit }
        : null,
  });
  if (part) return formatQuantityLocalized(t, part.amount, part.symbol);
  return formatQuantityLocalized(
    t,
    formatDecimalQty(move.quantity),
    move.uom_symbol,
  );
}

/** Why the movement was made: a removal's reason, or that a number was put
 *  right by something other than a hand, such as an imported file. */
export function moveReasonLabel(t: TranslateFn, reason: string): string {
  return reason === "correction"
    ? t("inventory:moves.source.correction")
    : archivedReasonLabel(t, reason);
}

/** The word each kind of source reads. The table keeps the wire's id out of
 *  the key, and check-i18n-keys reads every value here as a used key. */
const SOURCE_KEYS: Record<string, string> = {
  document: "inventory:moves.source.document",
  item: "inventory:moves.source.item",
  correction: "inventory:moves.source.correction",
  adjustment: "inventory:moves.source.adjustment",
  maker_production: "inventory:moves.source.maker_production",
  item_history: "inventory:moves.source.item_history",
  opening_balance: "inventory:moves.source.opening_balance",
  import: "inventory:moves.source.import",
  recipe_picking: "inventory:moves.source.recipe_picking",
  location_relocation: "inventory:moves.source.location_relocation",
  item_deletion: "inventory:moves.source.item_deletion",
  item_restore: "inventory:moves.source.item_restore",
};

/**
 * The kind of source a movement names. Cooking writes the goods it took and
 * the goods it put back under one source, so a return says so: both read
 * "Cooking" otherwise, and the ledger could not tell a take from its undoing.
 * A source this build does not know is printed as it came.
 */
export function moveSourceKind(t: TranslateFn, move: StockMoveRow): string {
  const type = move.reference_type ?? "";
  if (
    type === "recipe_picking" &&
    !move.from_location_id &&
    move.to_location_id
  ) {
    return t("inventory:moves.cookingPutBack");
  }
  const key = SOURCE_KEYS[type];
  return key ? t(key) : type;
}
