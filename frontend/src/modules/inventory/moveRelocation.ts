import { useTranslation } from "react-i18next";
import type { StockMoveRow } from "@/lib/api/stockMoves";
import { LOCATION_PATH_SEPARATOR } from "@/utils/helpers";

/** How a movement of a location carried with its stock reads, or `null`. */
export interface RelocationReading {
  from: string;
  to: string;
  kind: string;
}

/**
 * Route and source of a row a physical location move wrote. It names the same shelf on
 * both ends, so it reads the location's path before and after ("Main Warehouse › Cold
 * Storage → Pantry Building › Cold Storage"; a top-level location has its name alone),
 * and the source names the moved location. Shared by the table and the cards.
 */
export function useRelocationReading(): (
  move: StockMoveRow,
) => RelocationReading | null {
  const { t } = useTranslation("inventory");
  return (move) => {
    if (move.reference_type !== "location_relocation") return null;
    const topLevel = t("inventory:moves.topLevel");
    const name = move.relocated_location_name;
    const at = (parentPath: string | null | undefined) => {
      if (!name) return parentPath ?? topLevel;
      return parentPath
        ? `${parentPath}${LOCATION_PATH_SEPARATOR}${name}`
        : name;
    };
    return {
      from: at(move.relocated_from_path),
      to: at(move.relocated_to_path),
      kind: move.relocated_location_name
        ? t("inventory:moves.movedWith", {
            name: move.relocated_location_name,
          })
        : t("inventory:moves.source.location_relocation"),
    };
  };
}
