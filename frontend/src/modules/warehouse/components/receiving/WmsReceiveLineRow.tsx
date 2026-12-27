import { useTranslation } from "react-i18next";
import {
  RotateCcw,
  MinusCircle,
  SkipForward,
  CheckCircle2,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import type { WmsReceiveLine } from "@/modules/warehouse/api/documents_receiving";
import { floorPutaway } from "@/modules/warehouse/landedLocation";
import { isRaisedTypedCount } from "@/modules/warehouse/lineStatus";
import { ShelfSelect } from "@/modules/warehouse/components/LineTargetPicker";
import { ProductCode } from "@/modules/warehouse/components/ProductCode";
import { cn } from "@/lib/utils";
import ShelfConfirmation, {
  type ShelfConfirmationState,
} from "../ShelfConfirmation";
import {
  formatDate,
  formatQuantityLocale,
  formatQuantityValue,
} from "@/utils/formatters";

interface Props {
  line: WmsReceiveLine;
  /** Set when the session asks for the shelf's label before the product. */
  shelfState?: ShelfConfirmationState | null;
  onUndo: (line: WmsReceiveLine) => void;
  onFullReceive: (line: WmsReceiveLine) => void;
  onShortReceive: (line: WmsReceiveLine) => void;
  onSkip: (line: WmsReceiveLine) => void;
  targetLocationId?: string | null;
  targetChangePending?: boolean;
  onTargetChange?: (line: WmsReceiveLine, target: string | null) => void;
}

const STATUS_STYLES: Record<string, string> = {
  received:
    "border-success-300 bg-success-50 hover:bg-success-100 active:bg-success-100",
  short: "border-amber-300 bg-amber-50 hover:bg-amber-100 active:bg-amber-100",
  partial: "border-blue-300 bg-blue-50 hover:bg-blue-100 active:bg-blue-100",
  pending: "border-border bg-surface-card",
  skipped: "border-border bg-surface-inset opacity-50",
};

const STATUS_LABEL_KEYS: Record<string, string> = {
  received: "receiving.line.received",
  short: "receiving.line.short",
  partial: "receiving.line.partial",
  pending: "receiving.line.pending",
  skipped: "receiving.line.skipped",
};

/** The colours the picking row uses for the same states. */
const STATUS_VARIANTS: Record<
  string,
  "success" | "warning" | "secondary" | "danger" | "info"
> = {
  received: "success",
  short: "warning",
  partial: "info",
  pending: "secondary",
  skipped: "secondary",
};

/**
 * The word on the row's badge. A line part of which arrived is still
 * ``pending``, with the pending line's actions, but "Pending" beside "2/4"
 * would be wrong.
 */
function displayStatus(line: WmsReceiveLine): string {
  if (line.status === "pending" && line.received_quantity > 0) return "partial";
  return line.status;
}

/**
 * Where this line's goods are going. The office page's one sentence ("Shelf A -
 * Top is full (199/200), the line lands there anyway") wraps into a paragraph
 * on a phone, so here the shelf has its own line and the numbers go under it.
 */
function PlannedShelf({ line }: { line: WmsReceiveLine }) {
  const { t } = useTranslation("warehouse");
  const planned = floorPutaway(line);
  if (!planned) return null;

  return (
    <div className="mt-1">
      <p
        className={cn(
          "text-xs font-medium",
          planned.overCapacity ? "text-amber-700" : "text-on-secondary",
        )}
      >
        {t("receiving.line.plannedAt", { location: planned.locationName })}
      </p>
      <PlannedShelfReason line={line} />
    </div>
  );
}

export function LotPartsNote({ line }: { line: WmsReceiveLine }) {
  const { t } = useTranslation("warehouse");
  if (!line.parts || line.parts.length < 2) return null;
  return (
    <ul aria-label={t("receiving.lots.title")} className="space-y-0.5">
      {line.parts.map((part) => (
        <li
          key={`${part.batch_number}|${part.expiry_date}`}
          className="text-xs text-on-secondary [overflow-wrap:anywhere]"
        >
          {[
            part.batch_number ?? t("receiving.lots.noNumber"),
            part.expiry_date &&
              t("receiving.lots.expires", {
                date: formatDate(part.expiry_date),
              }),
            formatQuantityLocalized(t, Number(part.quantity), line.uom_symbol),
          ]
            .filter(Boolean)
            .join(" · ")}
        </li>
      ))}
    </ul>
  );
}

/** The part of a line set aside in quarantine, and why. */
export function HeldBackNote({ line }: { line: WmsReceiveLine }) {
  const { t } = useTranslation("warehouse");
  // Nothing of a skipped line arrived, whatever its receipt expects to hold.
  if (line.status === "skipped" || !(Number(line.held_quantity) > 0)) {
    return null;
  }
  return (
    <p className="text-xs font-medium text-amber-700">
      {t("receiving.line.heldBack", {
        qty: formatQuantityValue(line.held_quantity ?? 0),
        unit: unitLabel(t, line.uom_symbol),
        reason: line.discrepancy_code
          ? t(`detail.discrepancyCodes.${line.discrepancy_code}`)
          : "",
      })}
    </p>
  );
}

/**
 * Why the plan chose this shelf, or what is wrong with it. The phone's item
 * card names the shelf in its own words and puts the same reasons under it.
 */
export function PlannedShelfReason({ line }: { line: WmsReceiveLine }) {
  const { t } = useTranslation("warehouse");
  const planned = floorPutaway(line);
  if (!planned) return null;

  const rule =
    planned.source === "rule"
      ? [
          planned.ruleMatchKey
            ? t(`detail.ruleMatchKeys.${planned.ruleMatchKey}`)
            : "",
          planned.ruleMatchName,
        ]
          .filter(Boolean)
          .join(" ")
      : "";

  return (
    <>
      {planned.overCapacity && planned.shelfFill !== null && (
        <p className="text-xs text-amber-700">
          {t("receiving.line.plannedFullShared", { fill: planned.shelfFill })}
        </p>
      )}
      {planned.overCapacity && planned.shelfFill === null && (
        <p className="text-xs text-amber-700">
          {t("receiving.line.plannedFull", {
            used: planned.capacityUsed
              ? formatQuantityLocale(planned.capacityUsed)
              : "—",
            max: planned.capacityMax
              ? formatQuantityLocale(planned.capacityMax)
              : "∞",
          })}
        </p>
      )}
      {planned.warning ? (
        <p className="text-xs text-amber-700">
          {t(`receiving.line.plannedWarning.${planned.warning}`)}
        </p>
      ) : (
        rule && (
          <p className="text-xs text-on-muted">
            {t("receiving.line.plannedByRule", { rule })}
          </p>
        )
      )}
    </>
  );
}

export default function WmsReceiveLineRow({
  line,
  shelfState,
  onUndo,
  onFullReceive,
  onShortReceive,
  onSkip,
  targetLocationId,
  targetChangePending,
  onTargetChange,
}: Props) {
  const { t } = useTranslation("warehouse");
  const resolved =
    line.status === "received" ||
    line.status === "short" ||
    line.status === "skipped";
  const badgeStatus = displayStatus(line);
  // A shelf can be changed while the goods are still in hand. Once the row is
  // resolved, the goods are already down.
  const canPick = Boolean(onTargetChange) && line.status === "pending";

  return (
    // A plain row, not a fake button: a screen reader would announce the whole row
    // as one button that does nothing.
    //
    // Laid out like the picking session's row, as the same person works both, often
    // one after the other.
    <div
      className={cn(
        "flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-border px-4 py-3 text-left",
        STATUS_STYLES[badgeStatus] ?? STATUS_STYLES.pending,
      )}
    >
      <div className="min-w-0 flex-1 basis-full sm:basis-0">
        {/* The whole name and batch code, uncut: both are read against the
            carton. They break inside a token only when it does not fit. */}
        <p className="text-sm font-medium text-on [overflow-wrap:anywhere]">
          {line.product_name ?? line.document_line_id}
        </p>
        <ProductCode code={line.product_code} />
        {/* Several lots are listed below, each with its own name. */}
        {line.lot_name && !(line.parts && line.parts.length > 1) && (
          <p className="text-xs text-on-muted [overflow-wrap:anywhere]">
            {line.lot_name}
          </p>
        )}
        <LotPartsNote line={line} />
        <HeldBackNote line={line} />
        <PlannedShelf line={line} />
        {shelfState && line.status === "pending" && (
          <ShelfConfirmation state={shelfState} kind="receiving" />
        )}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        {/* Once part of the line has arrived, both what landed and what was
            ordered, so a worker taking over an interrupted session sees what
            was already counted. */}
        <span className="text-xs text-on-secondary">
          {line.received_quantity > 0
            ? isRaisedTypedCount(
                line,
                line.received_quantity,
                line.expected_quantity,
              )
              ? formatQuantityValue(line.received_quantity)
              : `${formatQuantityValue(line.received_quantity)}/${formatQuantityValue(line.expected_quantity)}`
            : formatQuantityValue(line.expected_quantity)}{" "}
          {unitLabel(t, line.uom_symbol)}
        </span>
        <Badge variant={STATUS_VARIANTS[badgeStatus] ?? "secondary"}>
          {t(STATUS_LABEL_KEYS[badgeStatus] ?? "receiving.line.pending")}
        </Badge>

        {line.status === "pending" && (
          <>
            {/* Closes the line in full without typing the quantity. */}
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onFullReceive(line)}
              className="text-accent-600 hover:bg-accent-50 active:bg-accent-50"
              aria-label={t("receiving.line.fullReceiveAction")}
              title={t("receiving.line.fullReceiveAction")}
            >
              <CheckCircle2 size={16} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onShortReceive(line)}
              className="text-amber-600 hover:bg-amber-100 active:bg-amber-100"
              aria-label={t("receiving.line.shortReceiveAction")}
              title={t("receiving.line.shortReceiveAction")}
            >
              <MinusCircle size={16} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onSkip(line)}
              className="text-on-muted"
              aria-label={t("receiving.line.skipAction")}
              title={t("receiving.line.skipAction")}
            >
              <SkipForward size={16} />
            </Button>
          </>
        )}
        {resolved && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onUndo(line)}
            className="text-on-muted"
            aria-label={t("receiving.line.undoAction")}
            title={t("receiving.line.undoAction")}
          >
            <RotateCcw size={16} />
          </Button>
        )}
      </div>

      {/* The shelf picker takes a row of its own: inside the text column its
          width would follow the product name, and beside a long one it would
          cut the place off. */}
      {canPick && (
        <div className="basis-full">
          <ShelfSelect
            value={targetLocationId ?? null}
            plannedId={line.planned_location_id}
            disabled={targetChangePending}
            onChange={(target) => onTargetChange?.(line, target)}
            wrapperClassName="mt-1.5 max-w-full"
          />
        </div>
      )}
    </div>
  );
}
