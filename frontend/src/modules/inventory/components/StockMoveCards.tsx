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
import { useMoveReading } from "@/modules/inventory/hooks/useMoveReading";
import { formatDate } from "@/utils/helpers";
import {
  moveQuantityText,
  moveReasonLabel,
} from "@/modules/inventory/moveWording";
import type { StockMoveRow } from "@/lib/api/stockMoves";
import { MoveSource } from "./moves/MoveSource";
import { ApiKeyName } from "./ApiKeyName";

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
  const read = useMoveReading(moves);

  return (
    <ul className={asRows ? "divide-y divide-border" : "space-y-3"}>
      {moves.map((move) => {
        const { route, when, source } = read(move);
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
              <span className="row-name font-medium text-on max-md:text-sm">
                {!showProduct ? (
                  when.map((line) => (
                    <span key={line} className="block">
                      {line}
                    </span>
                  ))
                ) : move.product_name ? (
                  <Link
                    to={`/inventory/stock?template=${move.product_template_id}`}
                    className="inline-flex min-h-touch items-center text-on-primary hover:underline md:min-h-0"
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
              {source && <MoveSource {...source} />}
              {move.reason && (
                <Badge variant="outline">
                  {moveReasonLabel(t, move.reason)}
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
