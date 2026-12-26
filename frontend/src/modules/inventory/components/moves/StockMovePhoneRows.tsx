import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import type { StockMoveRow } from "@/lib/api/stockMoves";
import { PhoneList, PhoneListRow } from "@/module-sdk";
import { useMoveReading } from "@/modules/inventory/hooks/useMoveReading";
import type { MoveRouteReading } from "@/modules/inventory/moveRoute";
import {
  moveQuantityText,
  moveReasonLabel,
} from "@/modules/inventory/moveWording";
import { formatDate } from "@/utils/helpers";
import { ApiKeyName } from "../ApiKeyName";
import { MoveSource } from "./MoveSource";

function RouteLine({ route }: { route: MoveRouteReading }) {
  return (
    <p className="mt-0.5 break-words text-sm text-on-secondary">
      {route.kind === "correction" ? (
        (route.place ?? "—")
      ) : (
        <>
          <span>{route.from.name ?? route.from.outside}</span>{" "}
          <ArrowRight size={14} className="inline" aria-hidden="true" />{" "}
          <span>{route.to.name ?? route.to.outside}</span>
        </>
      )}
    </p>
  );
}

const PANEL_LINK =
  "inline-flex min-h-touch items-center break-words font-medium text-on-primary hover:underline";

/** What a movement says beyond its row, and the records it leads to. */
function MovePanel({
  move,
  reading,
}: {
  move: StockMoveRow;
  reading: ReturnType<ReturnType<typeof useMoveReading>>;
}) {
  const { t } = useTranslation(["inventory", "common", "items"]);
  return (
    <div className="space-y-1 text-sm text-on-secondary">
      <div className="flex flex-wrap items-center gap-x-4">
        {move.product_name && (
          <Link
            to={`/inventory/stock?template=${move.product_template_id}`}
            className={PANEL_LINK}
          >
            {t("inventory:stock.title")}
          </Link>
        )}
        {move.lot_name &&
          (move.lot_id ? (
            <Link to={`/inventory/lots/${move.lot_id}`} className={PANEL_LINK}>
              {t("inventory:lot.pageTitle")} {move.lot_name}
            </Link>
          ) : (
            <span>
              {t("inventory:lot.pageTitle")} {move.lot_name}
            </span>
          ))}
        {reading.source && <MoveSource {...reading.source} />}
        {move.reason && (
          <Badge variant="outline">{moveReasonLabel(t, move.reason)}</Badge>
        )}
      </div>
      {move.expiry_date && (
        <p>
          {t("inventory:moves.expires", { date: formatDate(move.expiry_date) })}
        </p>
      )}
      {move.user_name && <p className="break-words">{move.user_name}</p>}
      {move.api_key_name && <ApiKeyName name={move.api_key_name} />}
      {move.note && <p className="break-words">„{move.note}"</p>}
    </div>
  );
}

/** The movement ledger on a phone: a movement a row, one of them open. */
export function StockMovePhoneRows({ moves }: { moves: StockMoveRow[] }) {
  const { t } = useTranslation(["inventory", "common", "items"]);
  const [openId, setOpenId] = useState<string | null>(null);
  const read = useMoveReading(moves);
  return (
    <PhoneList data-testid="move-phone-list">
      {moves.map((move) => {
        const reading = read(move);
        const { route } = reading;
        return (
          <PhoneListRow
            key={move.id}
            title={move.product_name ?? "—"}
            onOpen={() =>
              setOpenId((current) => (current === move.id ? null : move.id))
            }
            expanded={openId === move.id}
            value={`${route.kind === "correction" ? route.sign : ""}${moveQuantityText(t, move)}`}
            panel={<MovePanel move={move} reading={reading} />}
          >
            <RouteLine route={route} />
            <p className="mt-0.5 text-xs text-on-muted">
              {reading.when.join(" · ")}
            </p>
          </PhoneListRow>
        );
      })}
    </PhoneList>
  );
}
