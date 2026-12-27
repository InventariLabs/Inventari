import { memo } from "react";
import { useTranslation } from "react-i18next";
import {
  CheckCircle2,
  Clock,
  MinusCircle,
  RotateCcw,
  SkipForward,
  MapPin,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { WmsPickLine } from "@/modules/warehouse/api/documents";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatDate, formatQuantityValue } from "@/utils/formatters";
import ShelfConfirmation, {
  type ShelfConfirmationState,
} from "../ShelfConfirmation";

const statusVariant: Record<
  string,
  "success" | "warning" | "secondary" | "danger"
> = {
  picked: "success",
  pending: "secondary",
  short: "warning",
  skipped: "secondary",
};

interface Props {
  line: WmsPickLine;
  /** A session over several dispatches: the row names its document. */
  showDocument?: boolean;
  /** Set when the session asks for the shelf's label before the product. */
  shelfState?: ShelfConfirmationState | null;
  /** Records the whole line at once. */
  onFullPick: (line: WmsPickLine) => void;
  onUndo: (line: WmsPickLine) => void;
  onShortPick: (line: WmsPickLine) => void;
  onSkip: (line: WmsPickLine) => void;
}

const WmsPickLineRow = memo(function WmsPickLineRow({
  line,
  showDocument = false,
  shelfState,
  onFullPick,
  onUndo,
  onShortPick,
  onSkip,
}: Props) {
  const { t } = useTranslation("warehouse");
  const variant = statusVariant[line.status] ?? "secondary";

  return (
    // A plain row, not a button, so a thumb that lands here while scrolling
    // records nothing.
    //
    // On a phone the name takes a line and the figures with the actions the
    // next, on every row alike. From `sm:` they share one line and the name
    // takes what is left, so a wider number does not move a row's buttons.
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-3 border-b border-border last:border-0">
      <div className="flex min-w-0 flex-1 basis-full gap-2 sm:basis-0">
        {line.status === "picked" || line.status === "short" ? (
          <CheckCircle2 size={16} className="text-accent-500 shrink-0" />
        ) : (
          <Clock size={16} className="text-on-muted shrink-0" />
        )}
        <div className="min-w-0">
          {showDocument && line.document_number && (
            <p className="text-xs font-medium text-on-secondary truncate">
              {line.document_number}
            </p>
          )}
          {/* The whole name and batch code, uncut: on a phone both are read
              against the carton. They break inside a token only when it does
              not fit. */}
          <p className="text-sm font-medium text-on [overflow-wrap:anywhere]">
            {line.product_name ?? t("picking.unknown_product")}
          </p>
          {line.bin_location && (
            // A flex item has min-width:auto, so without `min-w-0` on its own
            // span a long unbroken code would run under the quantity column.
            <p className="text-xs text-on-muted flex items-start gap-0.5">
              <MapPin size={10} className="mt-0.5 shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {line.bin_location}
              </span>
            </p>
          )}
          {shelfState && line.status === "pending" && (
            <ShelfConfirmation state={shelfState} kind="picking" />
          )}
          {line.lot_name && (
            <p className="text-xs text-on-muted [overflow-wrap:anywhere]">
              {t("picking.lot", { name: line.lot_name })}
            </p>
          )}
          {/* The date of the pack the draw reaches first: the batch's, or the
              record's own where the stock carries no batch. */}
          {line.expiry_date && (
            <p className="text-xs text-on-muted break-words">
              {t("picking.expires", {
                date: formatDate(line.expiry_date),
              })}
            </p>
          )}
        </div>
      </div>

      <div className="ml-auto flex items-center gap-2 shrink-0">
        <span className="text-xs text-on-secondary">
          {/* Once part of the line is picked, both what was scanned and what the
              document expects, as on the receiving row. */}
          {line.picked_quantity > 0
            ? `${formatQuantityValue(line.picked_quantity)}/${formatQuantityValue(line.expected_quantity)}`
            : formatQuantityValue(line.expected_quantity)}{" "}
          {unitLabel(t, line.uom_symbol)}
        </span>
        {/* No `capitalize`: the dictionary's case is the correct one. */}
        <Badge variant={variant}>{t(`picking.status.${line.status}`)}</Badge>

        {line.status === "pending" && (
          <div className="flex items-center gap-1">
            {/* The whole line in one tap, by the number the document expects. */}
            <Button
              type="button"
              onClick={() => onFullPick(line)}
              variant="ghost"
              size="icon"
              className="rounded text-accent-600 hover:bg-accent-50 active:bg-accent-50"
              title={t("picking.full_pick")}
              aria-label={t("picking.full_pick")}
            >
              <CheckCircle2 size={16} />
            </Button>
            <Button
              type="button"
              onClick={() => onShortPick(line)}
              variant="ghost"
              size="icon"
              className="rounded text-amber-500 hover:bg-amber-50"
              title={t("picking.short_pick")}
              aria-label={t("picking.short_pick")}
            >
              <MinusCircle size={16} />
            </Button>
            {/* The shortfall form and an explicit skip: a line that cannot be
                fully served leaves the session through one of the two. */}
            <Button
              type="button"
              onClick={() => onSkip(line)}
              variant="ghost"
              size="icon"
              className="rounded text-on-muted hover:bg-surface-inset"
              title={t("picking.skip_line")}
              aria-label={t("picking.skip_line")}
            >
              <SkipForward size={16} />
            </Button>
          </div>
        )}

        {/* A skip was one tap, so taking it back is one tap too. */}
        {(line.status === "picked" ||
          line.status === "short" ||
          line.status === "skipped") && (
          <Button
            type="button"
            onClick={() => onUndo(line)}
            variant="ghost"
            size="icon"
            className="rounded text-on-muted hover:bg-surface-inset"
            title={t("picking.undo_action")}
            aria-label={t("picking.undo_action")}
          >
            <RotateCcw size={16} />
          </Button>
        )}
      </div>
    </div>
  );
});

export default WmsPickLineRow;
