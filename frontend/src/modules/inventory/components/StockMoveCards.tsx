/**
 * The movement ledger on a phone — one card a movement.
 *
 * The desktop table is built for reading many rows at once; on a narrow
 * screen the same seven columns would wrap into gibberish, so the card branch
 * says the same things in a sentence order instead (UI_GUIDELINES §14.1).
 */
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { useModules } from "@/contexts/ModulesContext";
import { useDocumentNumbers } from "@/modules/inventory/hooks/useDocumentNumbers";
import { useMoveSourceLink } from "@/modules/inventory/moveSourceLink";
import { useRelocationReading } from "@/modules/inventory/moveRelocation";
import { readMoveRoute } from "@/modules/inventory/moveRoute";
import { momentLines } from "@/modules/shared/lib/momentLines";
import { formatDate } from "@/utils/helpers";
import {
  moveQuantityText,
  moveSourceKind,
} from "@/modules/inventory/moveWording";
import type { StockMoveRow } from "@/lib/api/stockMoves";
import { MoveSource } from "./moves/MoveSource";
import { ApiKeyName } from "./ApiKeyName";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";
import { archivedReasonLabel } from "@/modules/shared/lib/archiveReasons";

interface StockMoveCardsProps {
  moves: StockMoveRow[];
  /** False on a product's own card — the header already names the product. */
  showProduct?: boolean;
  /** Rows of the frame around them, not a card each. */
  asRows?: boolean;
}

/** One end of a movement: a place's path, or the word for the world outside,
 * which stays on one line beside a path that takes the rest of the row. */
function MoveEnd({
  place,
  outside,
}: {
  place: string | null | undefined;
  outside: string;
}) {
  return place != null ? (
    <span>{place}</span>
  ) : (
    <span className="shrink-0 whitespace-nowrap">{outside}</span>
  );
}

export function StockMoveCards({
  moves,
  showProduct = true,
  asRows = false,
}: StockMoveCardsProps) {
  const { t } = useTranslation(["inventory", "common", "items"]);
  const sourceLink = useMoveSourceLink();
  const placeName = useStorageLocationLabels(
    moves.flatMap((move) => [move.from_location_id, move.to_location_id]),
  );
  const relocation = useRelocationReading();
  const { isModuleEnabled } = useModules();
  // The same naming the table does: a source badge says "which one", not
  // only the kind — one ask to the register for the page's rows.
  const documents = useDocumentNumbers(
    moves.map((move) =>
      move.reference_type === "document" ? move.reference_id : null,
    ),
    isModuleEnabled("warehouse"),
  );
  // The world outside is declined by the end of the arrow it fills; a word
  // meaning "from outside" on the destination end reads every issue as an
  // arrival.
  const outsideFrom = t("inventory:moves.outsideFrom");
  const outsideTo = t("inventory:moves.outsideTo");

  return (
    <ul className={asRows ? "divide-y divide-border" : "space-y-3"}>
      {moves.map((move) => {
        const carried = relocation(move);
        const route = readMoveRoute(
          move,
          placeName,
          carried,
          outsideFrom,
          outsideTo,
        );
        const source =
          move.reference_type === "document" && move.reference_id
            ? documents.data?.[move.reference_id]
            : undefined;
        const when = momentLines(
          t,
          move.completed_at ?? move.created_at ?? "",
          source?.document_date,
        );
        return (
          <li
            key={move.id}
            className={
              asRows
                ? "space-y-1 py-3 text-sm"
                : "bg-surface-card rounded-xl shadow-sm border border-border p-4 space-y-2"
            }
          >
            <div className="flex items-start justify-between gap-3">
              {/* Something has to anchor the card. Where the product is a
                given, the date is what tells one movement from the next. */}
              <span className="row-name font-medium text-on">
                {!showProduct ? (
                  when.map((line) => (
                    <span key={line} className="block">
                      {line}
                    </span>
                  ))
                ) : move.product_name ? (
                  <Link
                    to={`/inventory/stock?template=${move.product_template_id}`}
                    className="inline-flex min-h-11 items-center text-on-primary hover:underline md:min-h-0"
                  >
                    {move.product_name}
                  </Link>
                ) : (
                  "—"
                )}
              </span>
              <span className="tabular-nums text-on whitespace-nowrap">
                {route.kind === "correction" && route.sign}
                {moveQuantityText(t, move)}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-sm text-on-secondary">
              {route.kind === "correction" ? (
                <span className="text-on">{route.place ?? "—"}</span>
              ) : (
                <>
                  <MoveEnd
                    place={route.from.name}
                    outside={route.from.outside}
                  />
                  <ArrowRight
                    size={14}
                    className="shrink-0"
                    aria-hidden="true"
                  />
                  <MoveEnd place={route.to.name} outside={route.to.outside} />
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-on-muted">
              {/* Joined once, so dropping any one of them never leaves a
                separator hanging at the front of the line. */}
              <span>
                {[
                  ...(showProduct ? when : []),
                  move.lot_name,
                  move.expiry_date
                    ? t("inventory:moves.expires", {
                        date: formatDate(move.expiry_date),
                      })
                    : null,
                  move.user_name,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {move.api_key_name && <ApiKeyName name={move.api_key_name} />}
              {move.reference_type
                ? // The same source the table shows, leading to the same page —
                  // the phone reading asks the same question of a movement.
                  (() => {
                    const kind = carried?.kind ?? moveSourceKind(t, move);
                    return (
                      <MoveSource
                        href={sourceLink(move)}
                        kind={kind}
                        number={
                          source?.number ?? move.reference_label ?? undefined
                        }
                      />
                    );
                  })()
                : null}
              {move.reason && (
                <Badge variant="outline">
                  {archivedReasonLabel(t, move.reason)}
                </Badge>
              )}
            </div>
            {move.note && (
              <p className="break-words text-xs text-on-muted">„{move.note}"</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
