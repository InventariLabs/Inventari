/**
 * The places a movement row names on its route, read once for every screen.
 *
 * A correction touches one shelf: its row carries that shelf as the origin or
 * the destination only because a movement needs at least one end. Reading it
 * as a move with the other end outside would call a corrected number a
 * receipt or an issue, so it names the shelf alone, and a sign on the
 * quantity says whether the number went up or down.
 */
import type { StockMoveRow } from "@/lib/api/stockMoves";
import type { RelocationReading } from "./moveRelocation";

export type PlaceName = (
  id: string | null | undefined,
  fallbackName: string | null | undefined,
) => string | null;

export interface MoveRouteEnd {
  name: string | null;
  outside: string;
}

export type MoveRouteReading =
  | { kind: "correction"; place: string | null; sign: "+" | "−" | "" }
  | { kind: "move"; from: MoveRouteEnd; to: MoveRouteEnd };

export function readMoveRoute(
  move: StockMoveRow,
  placeName: PlaceName,
  carried: RelocationReading | null,
  outsideFrom: string,
  outsideTo: string,
): MoveRouteReading {
  const fromName =
    carried?.from ??
    move.from_location_path ??
    placeName(move.from_location_id, move.from_location_name);
  const toName =
    carried?.to ??
    move.to_location_path ??
    placeName(move.to_location_id, move.to_location_name);
  // A file that overwrote a number is the row's source, so the correction is
  // said by its reason.
  if (move.reference_type === "correction" || move.reason === "correction") {
    // A deleted shelf leaves neither end, and so no direction to claim.
    const sign = move.from_location_id ? "−" : move.to_location_id ? "+" : "";
    return { kind: "correction", place: fromName ?? toName, sign };
  }
  return {
    kind: "move",
    from: { name: fromName, outside: outsideFrom },
    to: { name: toName, outside: outsideTo },
  };
}
