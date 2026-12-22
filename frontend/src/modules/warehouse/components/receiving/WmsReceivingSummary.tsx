import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle2 } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Sheet, SheetBody } from "@/components/ui/Sheet";
import type { WmsReceiveLine } from "@/modules/warehouse/api/documents_receiving";
import { formatQuantityValue } from "@/utils/formatters";
import { unitLabel } from "@/lib/i18nHelpers";
import { groupLinesByUnit } from "@/lib/unitQuantities";
import {
  figureOwner,
  handledLinesSummary,
  isRaisedTypedCount,
} from "../../lineStatus";
import { SkippedLineAnswers } from "../SkippedLineAnswers";
import type { SkipOutcome } from "../SkippedLineAnswers";

interface Props {
  lines: WmsReceiveLine[];
  /** The button: completes the document and books the stock. */
  onClose: () => void;
  /** Escape or a tap outside: leaves the document open, as received. */
  onLeave?: () => void;
  /** Called once, when the summary first appears. */
  onShown?: () => void;
  /** Takes a skip back: the line returns to the list to be received. */
  onUndoSkip?: (line: WmsReceiveLine) => void;
  /** Answers a skipped line as nothing received, under the code the person
   * chose: SHORTAGE records it as missing, OTHER as other. An order behind the
   * line keeps the quantity either way; otherwise the rest is owed on a
   * backorder or closed. */
  onAnswerSkip?: (line: WmsReceiveLine, code: SkipOutcome) => void;
  /** Disables the answers while one is on its way. */
  isLoading?: boolean;
  /** What the server said when an answer was refused. */
  error?: string | null;
}

export default function WmsReceivingSummary({
  lines,
  onClose,
  onLeave,
  onShown,
  onUndoSkip,
  onAnswerSkip,
  isLoading,
  error,
}: Props) {
  const { t } = useTranslation("warehouse");
  const [skipFault, setSkipFault] = useState<string>();
  const skipped = lines.filter((ln) => ln.status === "skipped");
  const answersSkips = onUndoSkip !== undefined && onAnswerSkip !== undefined;

  // A skipped line is put off, not short: closing the summary completes the
  // document, and it would book the line as nobody's decision.
  const close = () => {
    if (answersSkips && skipped.length > 0) {
      setSkipFault(t("receiving.summary.skippedDecide"));
      return;
    }
    onClose();
  };

  useEffect(() => {
    onShown?.();
    // Once, on appearing: the caller refreshes the document underneath.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Every line the document expected stays on the list, skipped ones
  // included: the counter above sums all expected units, so a line absent
  // from the list would be a hole in exactly the record a stockkeeper
  // files a claim from. A quantity is only that line's own measure: when
  // several products share one unit, their sum says "80 of 76 pieces" about
  // no product, so it carries the number of products it adds up. A unit
  // whose lines all belong to one product names it — two batches of it are
  // still that product's own quantity. The line list below keeps each
  // line's own quantity.
  const groups = groupLinesByUnit(lines, (ln) => ln.uom_symbol);
  // A line is handled once it was received in full or closed short; a
  // pending or skipped line still waits for work. The clean full lines are
  // done, and the handled lines with a discrepancy are the exceptions.
  const handledLines = lines.filter(
    (ln) =>
      ln.status === "short" ||
      (ln.status === "received" &&
        (ln.received_quantity >= ln.expected_quantity ||
          Boolean(ln.discrepancy_code))),
  );
  const doneLines = handledLines.filter(
    (ln) =>
      !ln.discrepancy_code && ln.received_quantity >= ln.expected_quantity,
  ).length;
  const exceptionCount = handledLines.length - doneLines;
  const totals = groups.map((group) => ({
    unit: group.unit,
    productName: group.lines[0].product_name,
    productCount: new Set(
      group.lines.map((ln) => ln.product_name ?? ln.document_line_id),
    ).size,
    received: group.lines.reduce((sum, ln) => sum + ln.received_quantity, 0),
    // A typed count that was raised never was a plan: what arrived is
    // the whole of it, as the closed receipt reads it.
    expected: group.lines.reduce(
      (sum, ln) =>
        sum +
        (isRaisedTypedCount(ln, ln.received_quantity, ln.expected_quantity)
          ? ln.received_quantity
          : ln.expected_quantity),
      0,
    ),
  }));

  const mixed = totals.some((total) => total.productCount > 1);

  return (
    <Sheet
      open
      // The button completes the document; every other way out leaves it
      // open, as received — the way the picking summary reads.
      onClose={() => onLeave?.()}
      zIndex="modal"
      maxWidth="md"
      aria-label={t("receiving.summary.title")}
    >
      {/* The sheet scrolls as one: a list with a scroll box of its own cut a
          skipped line's answers in half on a phone. */}
      <SheetBody className="p-6">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={22} className="text-success-600" />
            <h3 className="text-base font-semibold text-on">
              {t("receiving.summary.title")}
            </h3>
          </div>
        </div>

        <div className="mt-2 space-y-0.5 text-sm text-on-secondary">
          {mixed && (
            <p>
              {handledLinesSummary(
                t,
                handledLines.length,
                lines.length,
                exceptionCount,
              )}
            </p>
          )}
          {totals.map((total) => {
            // Beside units that mix products, a total has to say whose it
            // is: the product, or how many products it adds up.
            const owner = mixed
              ? figureOwner(t, total.productCount, total.productName)
              : null;
            return (
              <p key={total.unit ?? ""}>
                {t("receiving.summary.total", {
                  received: formatQuantityValue(total.received),
                  expected: formatQuantityValue(total.expected),
                  unit: total.unit
                    ? unitLabel(t, total.unit)
                    : t("common:unitsLabel", { defaultValue: "units" }),
                })}
                {owner && ` (${owner})`}
              </p>
            );
          })}
        </div>

        <div className="mt-4 space-y-1">
          {lines.map((ln) => (
            <div key={ln.id} className="rounded-lg bg-surface-inset px-3 py-2">
              <div className="flex items-start justify-between gap-3 text-sm">
                <span className="min-w-0 font-medium text-on [overflow-wrap:anywhere]">
                  {ln.product_name ?? ln.document_line_id}
                </span>
                <span className="shrink-0 text-on-secondary">
                  {formatQuantityValue(ln.received_quantity)}
                  {isRaisedTypedCount(
                    ln,
                    ln.received_quantity,
                    ln.expected_quantity,
                  )
                    ? ""
                    : `/${formatQuantityValue(ln.expected_quantity)}`}{" "}
                  {unitLabel(t, ln.uom_symbol)}
                </span>
              </div>
              {/* Chips under the name: beside it they were squeezed into three
                  lines on a phone. */}
              {(ln.status === "skipped" ||
                Number(ln.held_quantity ?? 0) > 0) && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {ln.status === "skipped" && (
                    <Badge variant="warning">
                      {t("receiving.line.skipped")}
                    </Badge>
                  )}
                  {Number(ln.held_quantity ?? 0) > 0 && (
                    <Badge variant="warning">
                      {t("detail.heldQuantitySummary", {
                        quantity: formatQuantityValue(ln.held_quantity),
                        unit: unitLabel(t, ln.uom_symbol),
                      })}
                    </Badge>
                  )}
                </div>
              )}
              {answersSkips && ln.status === "skipped" && (
                <div className="mt-2 space-y-2">
                  <SkippedLineAnswers
                    labels={{
                      undo: t("receiving.summary.skippedUndo"),
                      backorder: t("receiving.summary.skippedBackorder"),
                      notSent: t("receiving.summary.skippedNotComing"),
                    }}
                    onUndo={() => onUndoSkip(ln)}
                    onAnswer={(code) => {
                      setSkipFault(undefined);
                      onAnswerSkip(ln, code);
                    }}
                    isLoading={isLoading}
                  />
                  {/* What each answer does depends on whose the missing
                      quantity is: an order keeps it expected, a line with no
                      order gets a backorder draft or a closed gap. */}
                  <p className="text-sm text-on-secondary">
                    {ln.from_order
                      ? t("receiving.summary.skippedNoteOrder")
                      : t("receiving.summary.skippedNote")}
                  </p>
                </div>
              )}
            </div>
          ))}
        </div>

        {(skipFault ?? error) && (
          <p role="alert" className="mt-2 text-sm text-on-danger">
            {skipFault ?? error}
          </p>
        )}

        {/* Stock is booked when the summary is closed, not by the last scan. */}
        <p className="mt-4 text-xs text-on-muted">
          {t("receiving.summary.bookingNote", {
            action: t("receiving.summary.backToDocument"),
          })}
        </p>

        {/* The end of the path said "Done" and led nowhere. It leads back
            to the document, which is where the received lines are. */}
        <Button onClick={close} className="mt-5 w-full">
          {t("receiving.summary.backToDocument")}
        </Button>
      </SheetBody>
    </Sheet>
  );
}
