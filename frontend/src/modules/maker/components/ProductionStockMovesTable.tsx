import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { ArrowUpDown } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { readableQty } from "@/modules/maker/lib/readableQty";
import type { StockMove } from "@/modules/maker/types/maker";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";

interface ProductionStockMovesTableProps {
  stockMoves: StockMove[];
}

/** The stock moves a production order generated. */

/** A move's quantity, a small amount in the finer unit (18 g, not 0.018 kg). */
function movedQty(
  t: TFunction<"maker">,
  quantity: string | number,
  symbol: string | null | undefined,
): string {
  const shown = readableQty(quantity, symbol);
  return formatQuantityLocalized(t, shown.qty, shown.symbol);
}

export function ProductionStockMovesTable({
  stockMoves,
}: ProductionStockMovesTableProps) {
  const { t } = useTranslation("maker");
  const placeName = useStorageLocationLabels(
    stockMoves.flatMap((move) => [move.from_location_id, move.to_location_id]),
  );

  if (stockMoves.length === 0) return null;

  return (
    <div className="space-y-3">
      <h2 className="text-xs uppercase tracking-widest text-on-muted font-medium px-1 flex items-center gap-1">
        <ArrowUpDown size={12} />
        {t("detail.stockMoves")}
      </h2>
      <Card className="p-2">
        <div className="divide-y divide-border">
          <div className="grid grid-cols-[auto_1fr_auto] gap-4 p-3 text-xs uppercase tracking-widest text-on-muted font-medium">
            <span>{t("detail.stockMove.dir")}</span>
            <span>{t("detail.stockMove.product")}</span>
            <span className="text-right">{t("detail.stockMove.qty")}</span>
          </div>
          {stockMoves.map((move) => {
            // A side without an id has no location to name: consumption goes
            // into the run, a receipt comes out of it. An id whose name is gone
            // gets a label, not the identifier. A shelf moved elsewhere since
            // keeps the path it had at the run.
            const fromName = move.from_location_id
              ? (move.from_location_path ??
                placeName(move.from_location_id, move.from_location_name) ??
                t("detail.line.unknownLocation"))
              : null;
            const toName = move.to_location_id
              ? (move.to_location_path ??
                placeName(move.to_location_id, move.to_location_name) ??
                t("detail.line.unknownLocation"))
              : null;
            const trace =
              fromName && toName
                ? `${fromName} → ${toName}`
                : (fromName ?? toName);
            return (
              <div
                key={move.id}
                className="grid grid-cols-[auto_1fr_auto] gap-4 p-3 items-center text-sm"
              >
                <span className="text-lg">
                  {move.from_location_id ? "↓" : "↑"}
                </span>
                {/* Names rather than truncated UUIDs; the id stays in the
                    tooltip. */}
                <div className="min-w-0">
                  <div
                    className="text-sm text-on break-words"
                    title={move.product_template_id}
                  >
                    {move.product_template_name ??
                      t("detail.stockMove.unknownProduct")}
                  </div>
                  {move.lot_id && (
                    <div
                      className="text-xs text-on-muted mt-0.5 break-words"
                      title={move.lot_id}
                    >
                      {t("detail.stockMove.lot")}: {move.lot_code ?? "—"}
                    </div>
                  )}
                  {/* The arrow of the ingredients table above ("← Cold
                      Storage"). */}
                  {trace && (
                    <div
                      className="text-xs text-on-muted mt-0.5 break-words"
                      title={[move.from_location_id, move.to_location_id]
                        .filter(Boolean)
                        .join(" → ")}
                    >
                      {fromName && toName
                        ? trace
                        : fromName
                          ? `← ${trace}`
                          : `→ ${trace}`}
                    </div>
                  )}
                </div>
                {/* With the unit, as the ingredients table writes it. */}
                <div className="text-right font-medium">
                  {movedQty(t, move.quantity, move.uom_symbol)}
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
