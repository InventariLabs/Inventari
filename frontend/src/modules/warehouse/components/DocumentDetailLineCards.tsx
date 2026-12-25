import { DocumentLineExtra } from "@/modules/warehouse/components/DocumentLineExtra";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { useDocumentCurrency } from "@/hooks/useDocumentCurrency";
import {
  documentHasExecution,
  documentShowsLineStatus,
  getDocumentLineStatus,
  getDocumentLineStatusVariant,
  isRaisedTypedCount,
  lineCorrectionDelta,
  lineExecutedQuantity,
  linePrintsPlannedValue,
  shortfallOnLot,
  heldLineShortfall,
  shortageQuantitySummary,
} from "@/modules/warehouse/lineStatus";
import { landedElsewhere } from "@/modules/warehouse/landedLocation";
import { LineTargetPicker } from "@/modules/warehouse/components/LineTargetPicker";
import { PlannedPutawayLine } from "./PlannedPutawayLine";
import { ProductCode } from "./ProductCode";
import { unitLabel } from "@/lib/i18nHelpers";
import { useShowDocumentValue } from "@/modules/warehouse/hooks/useShowDocumentValue";
import type { WarehouseDocument } from "@/modules/warehouse/types";
import {
  CorrectionDirection,
  CorrectionQuantity,
  OriginalLineChange,
} from "./CorrectionQuantity";
import { UnitPriceText } from "@/modules/shared/components/UnitPrice";
import { formatDate, formatDecimalQty, formatMoney } from "@/utils/formatters";
import { useAdjustmentLinePlaces } from "@/modules/warehouse/hooks/useAdjustmentLinePlaces";
import { LineProductName } from "@/modules/warehouse/components/LineProductName";
import { UnmatchedLineBadge } from "@/modules/warehouse/components/UnmatchedLineBadge";

interface DocumentDetailLineCardsProps {
  document: WarehouseDocument;
  formatQuantity: (value: number) => string;
  targetChangePending?: boolean;
  onLineTargetChange?: (lineId: string, target: string | null) => void;
}

/**
 * The document's lines on a phone.
 *
 * The table this replaces below `sm` needed more width than a 390px screen has:
 * it scrolled sideways, and the column it cut first was the line status — the
 * one thing a warehouse worker opens the document to check. A card per
 * line puts the quantity next to the item name and stacks the rest underneath.
 *
 * A separate render branch for phones is the sanctioned pattern
 * (UI_GUIDELINES §14.1); the desktop list stays a real `<table>`.
 */
export function DocumentDetailLineCards({
  document,
  formatQuantity,
  targetChangePending,
  onLineTargetChange,
}: DocumentDetailLineCardsProps) {
  const currency = useDocumentCurrency(document.currency);
  const placeOf = useAdjustmentLinePlaces(document);
  const showsStatus =
    documentShowsLineStatus(document) &&
    document.lines.some(
      (line) =>
        getDocumentLineStatus(line, document.status) !== "DONE" ||
        lineCorrectionDelta(line) !== 0,
    );

  return (
    <ul className="divide-y divide-border">
      {document.lines.map((line) => (
        <LineCard
          key={line.id}
          document={document}
          line={line}
          place={placeOf(line)}
          showsStatus={showsStatus}
          formatQuantity={formatQuantity}
          currency={currency}
          targetChangePending={targetChangePending}
          onLineTargetChange={onLineTargetChange}
        />
      ))}
    </ul>
  );
}

interface LineCardProps {
  document: WarehouseDocument;
  line: WarehouseDocument["lines"][number];
  /** The shelf an adjustment's line corrects. */
  place: string | null;
  /** Some line of the document has a status worth telling from the others. */
  showsStatus: boolean;
  formatQuantity: (value: number) => string;
  currency: string | undefined;
  targetChangePending?: boolean;
  onLineTargetChange?: (lineId: string, target: string | null) => void;
}

function LineCard({
  document,
  line,
  place,
  showsStatus,
  formatQuantity,
  currency,
  targetChangePending,
  onLineTargetChange,
}: LineCardProps) {
  const { t } = useTranslation("warehouse");
  const isCorrection = document.type === "CORRECTION";
  // Price and gross belong to the documents that carry a value, and only
  // while the profile tracks it.
  const showValue = useShowDocumentValue(document.type);

  // Quantities ride the wire as decimal strings, so the raw fields become
  // numbers once, here — everything below compares or formats them.
  const expectedQuantity = Number(line.expected_quantity ?? line.quantity);
  // What the line stands at now: completed corrections restate what was
  // first booked without rewriting it.
  const doneQuantity = lineExecutedQuantity(line, document.status);
  const correctionDelta = lineCorrectionDelta(line);
  const lineStatus = getDocumentLineStatus(line, document.status);
  // The table prints a dash in an empty Unit cell to keep the column
  // aligned; a card has no column to hold open, so an unknown unit is
  // simply left out.
  const unit = line.uom?.symbol ? unitLabel(t, line.uom.symbol) : null;
  // Once any line has moved, a line whose done quantity is not its plan —
  // short, unmoved or over-received — prints what came in as its number and
  // the plan beside it: the planned number alone reads as arrived, and a
  // surplus never shows the quantity that entered stock. The quantities ride
  // the wire as decimal strings, so the comparison is numeric: "3.000" <
  // "10.000" is false lexicographically.
  //
  // A count somebody typed on the receive sheet raised above itself was never
  // planned by anyone, so there is no plan to print beside what came in.
  const raisedTypedCount = isRaisedTypedCount(
    line,
    doneQuantity,
    expectedQuantity,
  );
  const owesExecutionSummary =
    documentHasExecution(document) &&
    doneQuantity !== expectedQuantity &&
    !raisedTypedCount;
  const shortfall = shortfallOnLot(
    line,
    doneQuantity,
    expectedQuantity,
    document.status,
  );
  const valueIsPlanned = linePrintsPlannedValue(document, line);
  const executionSummary = shortfall
    ? t("detail.executionSummaryShortOnLot", {
        done: formatQuantity(doneQuantity),
        expected: formatQuantity(expectedQuantity),
        short: formatQuantity(shortfall),
      })
    : t("detail.executionSummary", {
        done: formatQuantity(doneQuantity),
        expected: formatQuantity(expectedQuantity),
      });
  const shortageSummary = shortageQuantitySummary(
    t,
    line,
    doneQuantity,
    expectedQuantity,
    document.status,
    formatQuantity,
  );
  const heldShortfall = heldLineShortfall(
    t,
    line,
    doneQuantity,
    expectedQuantity,
    document.status,
    formatQuantity,
  );

  // A document whose every line is done says so once, over the lines.
  const statusBadge = showsStatus && (
    <Badge
      variant={
        correctionDelta !== 0
          ? "info"
          : getDocumentLineStatusVariant(lineStatus)
      }
    >
      {correctionDelta !== 0
        ? t("detail.corrected")
        : t(`detail.lineStatuses.${lineStatus}`)}
    </Badge>
  );

  return (
    <li className="px-4 py-3 space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <span className="font-medium text-on break-words">
            <LineProductName
              name={line.name}
              templateId={line.product_template_id}
            />
          </span>
          <UnmatchedLineBadge document={document} line={line} />
          <ProductCode code={line.product_code} />
        </div>
        <div className="flex shrink-0 items-baseline gap-1.5 text-sm tabular-nums">
          {isCorrection ? (
            <CorrectionQuantity
              document={document}
              difference={expectedQuantity}
              formatQuantity={formatQuantity}
            />
          ) : (
            <span className="font-semibold text-on">
              {formatQuantity(
                owesExecutionSummary || raisedTypedCount
                  ? doneQuantity
                  : expectedQuantity,
              )}
            </span>
          )}
          {unit && <span className="text-on-secondary">{unit}</span>}
        </div>
      </div>

      {(statusBadge || owesExecutionSummary || isCorrection) && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-on-secondary">
          {statusBadge}
          {isCorrection && (
            <CorrectionDirection
              document={document}
              difference={expectedQuantity}
            />
          )}
          {owesExecutionSummary && <span>{executionSummary}</span>}
        </div>
      )}

      {correctionDelta !== 0 && (
        <OriginalLineChange
          delta={correctionDelta}
          uomSymbol={line.uom?.symbol}
          formatQuantity={formatQuantity}
        />
      )}

      {place && (
        <p className="text-xs text-on-secondary">
          {t("detail.lineLocation", { location: place })}
        </p>
      )}

      <PlannedPutawayLine document={document} line={line} />

      {onLineTargetChange && (
        <LineTargetPicker
          document={document}
          line={line}
          disabled={targetChangePending}
          onChange={onLineTargetChange}
        />
      )}

      {landedElsewhere(document, line) && (
        <p className="text-xs text-on-secondary">
          {t("detail.landedElsewhere", {
            location: landedElsewhere(document, line),
          })}
        </p>
      )}

      {line.source_location_name && (
        <p className="text-xs text-on-secondary">
          {t("detail.takenFrom", { location: line.source_location_name })}
        </p>
      )}

      <LineCardDetails
        line={line}
        currency={currency}
        showValue={showValue}
        valueIsPlanned={valueIsPlanned}
        shortageSummary={shortageSummary}
        heldShortfall={heldShortfall}
      />
      <DocumentLineExtra document={document} line={line} />
    </li>
  );
}

/**
 * Everything under the quantity line: value, lot and expiry, notes, and the
 * discrepancy the receiver recorded. Its own component because each of those
 * is conditional, and together they carry more branches than one function is
 * allowed to hold.
 */
function LineCardDetails({
  line,
  currency,
  showValue,
  valueIsPlanned,
  shortageSummary,
  heldShortfall,
}: Pick<LineCardProps, "line" | "currency"> & {
  showValue: boolean;
  valueIsPlanned: boolean;
  shortageSummary: string | null;
  heldShortfall: string | null;
}) {
  const { t, i18n } = useTranslation("warehouse");
  const discrepancyLabel = line.discrepancy_code
    ? t(`detail.discrepancyCodes.${line.discrepancy_code}`)
    : null;
  const lotAndExpiry = [
    line.batch_number && `${t("lines.batchNumber")}: ${line.batch_number}`,
    line.expiry_date &&
      `${t("lines.expiryDate")}: ${formatDate(line.expiry_date)}`,
  ].filter(Boolean);

  return (
    <>
      {showValue && line.unit_price != null && (
        <>
          <p className="text-xs text-on-secondary">
            <UnitPriceText
              amount={line.unit_price}
              currency={currency}
              uomId={line.uom_id}
              uomSymbol={line.uom?.symbol}
            />
            {line.line_gross != null && (
              <>
                {" · "}
                <span className="text-on">
                  {formatMoney(line.line_gross, currency, i18n.language)}
                </span>
              </>
            )}
          </p>
          {valueIsPlanned && (
            <p className="text-xs text-on-secondary">
              {t("detail.valuePlanned")}
            </p>
          )}
        </>
      )}

      {lotAndExpiry.length > 0 && (
        <p className="text-xs text-on-secondary">{lotAndExpiry.join(" · ")}</p>
      )}

      {line.notes && (
        <p className="text-xs text-on-secondary whitespace-pre-wrap">
          {line.notes}
        </p>
      )}

      {(shortageSummary || discrepancyLabel || line.discrepancy_reason) && (
        <p className="text-xs text-amber-700 whitespace-pre-wrap">
          {shortageSummary ??
            (line.discrepancy_reason
              ? t("detail.discrepancySummaryWithNote", {
                  code: discrepancyLabel,
                  reason: line.discrepancy_reason,
                })
              : t("detail.discrepancySummaryCodeOnly", {
                  code: discrepancyLabel,
                }))}
        </p>
      )}
      {Number(line.unscanned_quantity) > 0 && (
        <p className="text-xs text-amber-700">
          {t("detail.unscannedSummary", {
            quantity: formatDecimalQty(line.unscanned_quantity),
            unit: unitLabel(t, line.uom?.symbol ?? ""),
          })}
        </p>
      )}
      {Number(line.held_quantity ?? 0) > 0 && (
        <p className="text-xs text-amber-700">
          {t("detail.heldQuantitySummary", {
            quantity: formatDecimalQty(line.held_quantity),
            unit: unitLabel(t, line.uom?.symbol ?? ""),
          })}
        </p>
      )}
      {heldShortfall && (
        <p className="text-xs text-amber-700">{heldShortfall}</p>
      )}
    </>
  );
}
