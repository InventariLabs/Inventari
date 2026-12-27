import { useTranslation } from "react-i18next";
import { useModules } from "@/contexts/ModulesContext";
import type { StockMoveRow } from "@/lib/api/stockMoves";
import { useDocumentNumbers } from "@/modules/inventory/hooks/useDocumentNumbers";
import { useRelocationReading } from "@/modules/inventory/moveRelocation";
import { readMoveRoute } from "@/modules/inventory/moveRoute";
import { useMoveSourceLink } from "@/modules/inventory/moveSourceLink";
import { moveSourceKind } from "@/modules/inventory/moveWording";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";
import { momentLines } from "@/modules/shared/lib/momentLines";

/**
 * How a list reads the movements of a page: the route, the moment and
 * the source of each, with one request for the numbers of all their documents.
 */
export function useMoveReading(moves: StockMoveRow[]) {
  const { t } = useTranslation(["inventory", "common", "items"]);
  const sourceLink = useMoveSourceLink();
  const placeName = useStorageLocationLabels(
    moves.flatMap((move) => [move.from_location_id, move.to_location_id]),
  );
  const relocation = useRelocationReading();
  const { isModuleEnabled } = useModules();
  const documents = useDocumentNumbers(
    moves.map((move) =>
      move.reference_type === "document" ? move.reference_id : null,
    ),
    isModuleEnabled("warehouse"),
  );

  return (move: StockMoveRow) => {
    const carried = relocation(move);
    const document =
      move.reference_type === "document" && move.reference_id
        ? documents.data?.[move.reference_id]
        : undefined;
    return {
      // The world outside is declined by the end of the arrow it fills; a word
      // meaning "from outside" on the destination end reads every issue as an
      // arrival.
      route: readMoveRoute(
        move,
        placeName,
        carried,
        t("inventory:moves.outsideFrom"),
        t("inventory:moves.outsideTo"),
      ),
      when: momentLines(
        t,
        move.completed_at ?? move.created_at ?? "",
        document?.document_date,
      ),
      source: move.reference_type
        ? {
            href: sourceLink(move),
            kind: carried?.kind ?? moveSourceKind(t, move),
            number: document?.number ?? move.reference_label ?? undefined,
          }
        : null,
    };
  };
}
