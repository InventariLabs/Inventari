/**
 * The places a movement row names on its route, for every screen. A correction touches
 * one shelf, given as origin or destination only because a movement needs an end; read
 * as a move from or to outside it would look like a receipt or issue, so it names the
 * shelf alone with a sign.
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
  // An import that overwrote a number is the row's source, so the reason says it is a
  // correction.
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
