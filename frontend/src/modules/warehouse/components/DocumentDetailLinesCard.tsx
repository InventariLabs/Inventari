import { Package } from "lucide-react";
import { TableOrCards } from "@/module-sdk";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { PHONE_QUERY } from "@/module-sdk";
import { Card } from "@/components/ui/Card";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useDocumentCurrency } from "@/hooks/useDocumentCurrency";
import { DocumentLineExtra } from "@/modules/warehouse/components/DocumentLineExtra";
import { DocumentDetailLineCards } from "@/modules/warehouse/components/DocumentDetailLineCards";
import { landedElsewhere } from "@/modules/warehouse/landedLocation";
import { LineTargetPicker } from "@/modules/warehouse/components/LineTargetPicker";
import { LineProductName } from "@/modules/warehouse/components/LineProductName";
import { UnmatchedLineBadge } from "@/modules/warehouse/components/UnmatchedLineBadge";
import { PlannedPutawayLine } from "./PlannedPutawayLine";
import { ProductCode } from "./ProductCode";
import {
  documentHasExecution,
  documentShowsLineStatus,
  isRaisedTypedCount,
  getDocumentLineStatus,
  getDocumentLineStatusVariant,
  lineCorrectionDelta,
  lineExecutedQuantity,
  linePrintsPlannedValue,
  linesProgress,
  shortfallOnLot,
  heldLineShortfall,
  shortageQuantitySummary,
} from "@/modules/warehouse/lineStatus";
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

interface DocumentDetailLinesCardProps {
  document: WarehouseDocument;
  formatQuantity: (value: number) => string;
  targetChangePending?: boolean;
  onLineTargetChange?: (lineId: string, target: string | null) => void;
}

const isCorrection = (doc: WarehouseDocument) => doc.type === "CORRECTION";

export function DocumentDetailLinesCard({
  document,
  formatQuantity,
  targetChangePending,
  onLineTargetChange,
}: DocumentDetailLinesCardProps) {
  const { t, i18n } = useTranslation("warehouse");
  const currency = useDocumentCurrency(document.currency);
  // Price and gross columns belong to the documents that carry a value —
  // receipts and issues — and only while the profile tracks it. A stored
  // value on a transfer is still stored and registered; this card just
  // does not print it.
  const showValue = useShowDocumentValue(document.type);
  const placeOf = useAdjustmentLinePlaces(document);

  const isPhone = useMediaQuery(PHONE_QUERY);
  const progress = isPhone ? linesProgress(t, document) : null;

  const hasValueColumns =
    showValue && document.lines.some((l) => l.unit_price != null);

  return (
    <Card className="overflow-hidden p-0">
      <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-border">
        {/* First level of content under the page title (UI_GUIDELINES §2.11). */}
        <h2 className="font-medium text-on text-sm">
          {t("fields.lines")}
          {!progress && (
            <span className="ml-2 text-xs text-on-muted font-normal">
              {t("detail.linesCount", { count: document.lines.length })}
            </span>
          )}
        </h2>
        {progress && (
          <span className="min-w-0 text-right text-xs text-on-muted">
            {progress}
          </span>
        )}
      </div>

      {document.lines.length === 0 ? (
        <div className="flex flex-col items-center py-10 gap-2">
          <Package size={28} className="text-on-muted" />
          <p className="text-sm text-on-secondary">{t("detail.noLines")}</p>
        </div>
      ) : (
        /* From `sm` up the lines are a real table (UI_GUIDELINES §14.1).
           Below it they would need more width than the screen has, and the
           first column to fall off the edge was the line status. */
        <TableOrCards
          below="sm"
          cards={
            <DocumentDetailLineCards
              document={document}
              formatQuantity={formatQuantity}
              targetChangePending={targetChangePending}
              onLineTargetChange={onLineTargetChange}
            />
          }
          table={
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left border-b border-border bg-surface-raised/50">
                    <th
                      scope="col"
                      className="px-4 py-2.5 text-xs font-medium text-on-muted w-8"
                    >
                      {t("detail.lineNumber")}
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-2.5 text-xs font-medium text-on-muted"
                    >
                      {t("lines.item")}
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-2.5 text-xs font-medium text-on-muted text-right"
                    >
                      {t("lines.quantity")}
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-2.5 text-xs font-medium text-on-muted"
                    >
                      {t("lines.unit")}
                    </th>
                    {hasValueColumns && (
                      <>
                        <th
                          scope="col"
                          className="px-4 py-2.5 text-xs font-medium text-on-muted text-right hidden sm:table-cell"
                        >
                          {t("lines.unitPrice")}
                        </th>
                        <th
                          scope="col"
                          className="px-4 py-2.5 text-xs font-medium text-on-muted text-right hidden sm:table-cell"
                        >
                          {t("lines.lineGross")}
                        </th>
                      </>
                    )}
                    {documentShowsLineStatus(document) && (
                      <th
                        scope="col"
                        className="px-4 py-2.5 text-xs font-medium text-on-muted"
                      >
                        {t("detail.lineStatus")}
                      </th>
                    )}
                    <th
                      scope="col"
                      className="px-4 py-2.5 text-xs font-medium text-on-muted hidden sm:table-cell"
                    >
                      {t("lines.batchNumber")}
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-2.5 text-xs font-medium text-on-muted hidden sm:table-cell"
                    >
                      {t("lines.expiryDate")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {document.lines.map((line) => {
                    // Quantities ride the wire as decimal strings, so the raw
                    // fields become numbers once, here — everything below
                    // compares or formats them.
                    const expectedQuantity = Number(
                      line.expected_quantity ?? line.quantity,
                    );
                    // What the line stands at now: completed corrections
                    // restate what was first booked without rewriting it.
                    const doneQuantity = lineExecutedQuantity(
                      line,
                      document.status,
                    );
                    const correctionDelta = lineCorrectionDelta(line);
                    const lineStatus = getDocumentLineStatus(
                      line,
                      document.status,
                    );
                    // Once any line has moved, a line whose done quantity is not
                    // its plan — short, unmoved or over-received — prints what
                    // came in as its number and the plan beside it: the planned
                    // number alone reads as arrived, and a surplus never shows
                    // the quantity that entered stock. The quantities ride the
                    // wire as decimal strings, so the comparison is numeric:
                    // "3.000" < "10.000" is false lexicographically.
                    //
                    // A count typed on the receive sheet and then raised was
                    // never a plan, so it prints no plan beside what came in.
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
                    const discrepancyLabel = line.discrepancy_code
                      ? t(`detail.discrepancyCodes.${line.discrepancy_code}`)
                      : null;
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
                    const valueIsPlanned = linePrintsPlannedValue(
                      document,
                      line,
                    );

                    return (
                      <tr
                        key={line.id}
                        className="border-b border-border last:border-b-0 hover:bg-surface-raised/30 transition-colors"
                      >
                        <td className="px-4 py-3 text-on-muted text-xs">
                          {line.line_number}
                        </td>
                        <td className="px-4 py-3">
                          <LineNameCell
                            document={document}
                            line={line}
                            place={placeOf(line)}
                            discrepancyLabel={discrepancyLabel}
                            shortageSummary={shortageSummary}
                            heldShortfall={heldShortfall}
                            targetChangePending={targetChangePending}
                            onLineTargetChange={onLineTargetChange}
                          />
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-on">
                          {isCorrection(document) ? (
                            <div className="flex flex-col items-end">
                              <CorrectionQuantity
                                document={document}
                                difference={expectedQuantity}
                                formatQuantity={formatQuantity}
                              />
                              <CorrectionDirection
                                document={document}
                                difference={expectedQuantity}
                              />
                            </div>
                          ) : (
                            <div className="flex flex-col items-end">
                              <div className="font-semibold">
                                {formatQuantity(
                                  owesExecutionSummary || raisedTypedCount
                                    ? doneQuantity
                                    : expectedQuantity,
                                )}
                              </div>
                              {/* The received number printed, not parked
                                      in a tooltip: it was invisible on touch,
                                      in print and in copied text. `font-sans`:
                                      the cell is mono and the sentence is
                                      prose. */}
                              {owesExecutionSummary && (
                                <span className="font-sans text-xs text-on-secondary">
                                  {executionSummary}
                                </span>
                              )}
                              {correctionDelta !== 0 && (
                                <OriginalLineChange
                                  delta={correctionDelta}
                                  uomSymbol={line.uom?.symbol}
                                  formatQuantity={formatQuantity}
                                />
                              )}
                              {/* Only while execution is genuinely part-done. An
                              empty track under every number in a read-only
                              table reads as an underlined input field, and a
                              full one says nothing the status badge does not.
                              The bar is also a meter, so it says so. */}
                              {doneQuantity > 0 &&
                                doneQuantity < expectedQuantity && (
                                  <div
                                    role="meter"
                                    aria-valuemin={0}
                                    aria-valuemax={expectedQuantity}
                                    aria-valuenow={doneQuantity}
                                    aria-label={executionSummary}
                                    className="mt-1.5 h-1 w-12 bg-surface-inset rounded-full overflow-hidden"
                                  >
                                    <div
                                      className="h-full bg-accent-500 transition-all duration-500"
                                      style={{
                                        width: `${Math.min(100, (doneQuantity / expectedQuantity) * 100)}%`,
                                      }}
                                    />
                                  </div>
                                )}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-on-secondary">
                          {unitLabel(t, line.uom?.symbol ?? "")}
                        </td>
                        {hasValueColumns && (
                          <>
                            <td className="px-4 py-3 text-right font-mono text-on hidden sm:table-cell">
                              <UnitPriceText
                                amount={line.unit_price}
                                currency={currency}
                                uomId={line.uom_id}
                                uomSymbol={line.uom?.symbol}
                              />
                            </td>
                            <td className="px-4 py-3 text-right font-mono font-medium text-on hidden sm:table-cell">
                              {formatMoney(
                                line.line_gross,
                                currency,
                                i18n.language,
                              )}
                              {valueIsPlanned && (
                                <div className="font-sans text-xs font-normal text-on-secondary">
                                  {t("detail.valuePlanned")}
                                </div>
                              )}
                            </td>
                          </>
                        )}
                        {documentShowsLineStatus(document) && (
                          <td className="px-4 py-3">
                            {correctionDelta !== 0 ? (
                              <Badge variant="info">
                                {t("detail.corrected")}
                              </Badge>
                            ) : (
                              <Badge
                                variant={getDocumentLineStatusVariant(
                                  lineStatus,
                                )}
                              >
                                {t(`detail.lineStatuses.${lineStatus}`)}
                              </Badge>
                            )}
                          </td>
                        )}
                        <td className="px-4 py-3 text-on-secondary hidden sm:table-cell">
                          {line.batch_number ?? "—"}
                        </td>
                        <td className="px-4 py-3 text-on-secondary hidden sm:table-cell">
                          {line.expiry_date
                            ? formatDate(line.expiry_date)
                            : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          }
        />
      )}
    </Card>
  );
}

interface LineNameCellProps {
  document: WarehouseDocument;
  line: WarehouseDocument["lines"][number];
  /** The shelf an adjustment's line corrects. */
  place: string | null;
  discrepancyLabel: string | null;
  /** What a short line received and still misses, when it declared a shortage. */
  shortageSummary: string | null;
  /** What a line that holds goods back still misses beside them. */
  heldShortfall: string | null;
  targetChangePending?: boolean;
  onLineTargetChange?: (lineId: string, target: string | null) => void;
}

/**
 * The item column of a table row: the name and every sentence the line has
 * to say about itself — where it will land, the shelf the worker named,
 * where it did land, the shelf it takes from, notes, and the recorded
 * discrepancy. Its own component
 * because together those branches outgrew the row's render function.
 */
function LineNameCell({
  document,
  line,
  place,
  discrepancyLabel,
  shortageSummary,
  heldShortfall,
  targetChangePending,
  onLineTargetChange,
}: LineNameCellProps) {
  const { t } = useTranslation("warehouse");
  return (
    <>
      <div className="font-medium text-on">
        <LineProductName
          name={line.name}
          templateId={line.product_template_id}
        />
      </div>
      <UnmatchedLineBadge document={document} line={line} />
      <ProductCode code={line.product_code} />
      {place && (
        <div className="mt-1 text-xs text-on-secondary">
          {t("detail.lineLocation", { location: place })}
        </div>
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
        <div className="mt-1 text-xs text-on-secondary">
          {t("detail.landedElsewhere", {
            location: landedElsewhere(document, line),
          })}
        </div>
      )}
      {line.source_location_name && (
        <div className="mt-1 text-xs text-on-secondary">
          {t("detail.takenFrom", { location: line.source_location_name })}
        </div>
      )}
      {line.notes && (
        <div className="mt-1 text-xs text-on-secondary whitespace-pre-wrap">
          {line.notes}
        </div>
      )}
      {(shortageSummary || discrepancyLabel || line.discrepancy_reason) && (
        <div className="mt-1 text-xs text-amber-700 whitespace-pre-wrap">
          {shortageSummary ??
            (line.discrepancy_reason
              ? t("detail.discrepancySummaryWithNote", {
                  code: discrepancyLabel,
                  reason: line.discrepancy_reason,
                })
              : t("detail.discrepancySummaryCodeOnly", {
                  code: discrepancyLabel,
                }))}
        </div>
      )}
      {Number(line.unscanned_quantity) > 0 && (
        <div className="mt-1 text-xs text-amber-700">
          {t("detail.unscannedSummary", {
            quantity: formatDecimalQty(line.unscanned_quantity),
            unit: unitLabel(t, line.uom?.symbol ?? ""),
          })}
        </div>
      )}
      {Number(line.held_quantity ?? 0) > 0 && (
        <div className="mt-1 text-xs text-amber-700">
          {t("detail.heldQuantitySummary", {
            quantity: formatDecimalQty(line.held_quantity),
            unit: unitLabel(t, line.uom?.symbol ?? ""),
          })}
        </div>
      )}
      {heldShortfall && (
        <div className="mt-1 text-xs text-amber-700">{heldShortfall}</div>
      )}
      <DocumentLineExtra document={document} line={line} />
    </>
  );
}
