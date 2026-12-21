import type {
  DocumentLine,
  DocumentLineStatus,
} from "@/modules/warehouse/types";

/** What the status of a line is read from; quantities may be strings (the wire) or numbers (an edit in progress). */
type LineProgress = Pick<
  DocumentLine,
  "line_status" | "discrepancy_code" | "quantity"
> & {
  expected_quantity?: number | string | null;
  done_quantity?: number | string | null;
};

/** The quantity fields a line carries, as the wire sends them. */
type LineQuantities = Pick<DocumentLine, "quantity"> & {
  expected_quantity?: number | string | null;
  done_quantity?: number | string | null;
  corrected_quantity?: number | string | null;
  correction_delta?: number | string | null;
};

/** What completed corrections have added to or taken off a line. */
export function lineCorrectionDelta(line: {
  correction_delta?: number | string | null;
}): number {
  return Number(line.correction_delta ?? 0);
}

/**
 * What a line executed, restated by completed corrections when the server
 * names the resulting quantity. A corrected receipt keeps its booked
 * ``done_quantity``; the line's figure on screen is what it stands at now.
 */
export function lineExecutedQuantity(
  line: LineQuantities,
  documentStatus: string,
): number {
  const { done } = printedQuantities(line, documentStatus);
  if (line.corrected_quantity == null || line.corrected_quantity === "") {
    return done;
  }
  const corrected = Number(line.corrected_quantity);
  return Number.isFinite(corrected) ? corrected : done;
}

/** The quantities a line prints, as numbers: a plan until the line moves. */
function printedQuantities(line: LineQuantities, documentStatus: string) {
  const expected = Number(line.expected_quantity ?? line.quantity);
  // Quantities ride the wire as decimal strings; "3.000" < "10.000" is false
  // lexicographically, so every comparison below is numeric.
  const done = Number(
    line.done_quantity ??
      (documentStatus === "DRAFT" || documentStatus === "CANCELLED"
        ? 0
        : expected),
  );
  return { expected, done };
}

export function getDocumentLineStatus(
  line: LineProgress,
  documentStatus: string,
): DocumentLineStatus {
  if (line.line_status) {
    return line.line_status;
  }

  const { expected: expectedQuantity, done: doneQuantity } = printedQuantities(
    line,
    documentStatus,
  );

  if (line.discrepancy_code) {
    return "EXCEPTION";
  }
  // Quantities ride the wire as decimal strings and become numbers above:
  // both sides as strings compare lexicographically ("3.000" >= "10.000"
  // is false), so the line reads as pending forever.
  if (doneQuantity >= expectedQuantity) {
    return "DONE";
  }
  if (doneQuantity > 0) {
    return "PARTIAL";
  }
  return "PENDING";
}

/**
 * Whether a line is said to be pending, partial or done. A correction states
 * differences, and a cancelled document did none of its work.
 */
export function documentShowsLineStatus(document: {
  type: string;
  status: string;
}): boolean {
  return document.type !== "CORRECTION" && document.status !== "CANCELLED";
}

export function getDocumentLineStatusVariant(status: DocumentLineStatus) {
  switch (status) {
    case "DONE":
      return "success" as const;
    case "PARTIAL":
      return "info" as const;
    case "EXCEPTION":
      return "warning" as const;
    default:
      return "secondary" as const;
  }
}

/**
 * True when the lines' shortfall is a fact the reader has to see per line:
 * either a line has moved (so an untouched neighbour owes its own
 * "done 0"), or the document completed and a zero is the run's result, not
 * the absence of one. A draft or a cancelled document has no result yet,
 * and a column of zeros there is noise the status badge covers.
 */
export function documentHasExecution(document: {
  status: string;
  lines: LineQuantities[];
}): boolean {
  if (document.status === "COMPLETED") return true;
  // What was counted before the document was cancelled never happened.
  if (document.status === "CANCELLED") return false;
  return document.lines.some(
    (line) => printedQuantities(line, document.status).done > 0,
  );
}

/**
 * True when the amount printed beside a line is its plan's, not the value of
 * the quantity printed with it.
 *
 * Until the document is posted, its lines are worth what they plan — the
 * figure the register and the approval threshold read. A line that has moved
 * prints what was done beside it, and where that is not the plan the planned
 * amount would otherwise read as the value of the goods on the screen. The
 * label says which figure the reader is looking at. A posted document has its
 * values recomputed from what was done, so it owes no label.
 */
export function linePrintsPlannedValue(
  document: { status: string; lines: LineQuantities[] },
  line: LineQuantities & Pick<DocumentLine, "unit_price">,
): boolean {
  if (document.status === "COMPLETED" || line.unit_price == null) return false;
  if (!documentHasExecution(document)) return false;
  const { expected, done } = printedQuantities(line, document.status);
  return done !== expected;
}

/**
 * True when a count somebody typed on the receive sheet was raised by what
 * arrived. That figure was never a plan, so no screen prints it as one beside
 * what came in.
 */
export function isRaisedTypedCount(
  line: { expected_is_count?: boolean },
  doneQuantity: number,
  expectedQuantity: number,
): boolean {
  return Boolean(line.expected_is_count) && doneQuantity > expectedQuantity;
}

/**
 * What a line's lot is short of its plan, when the line names a lot and the
 * shortfall is a fact rather than work left.
 *
 * A delivery that arrived short in several lots keeps the whole shortfall on
 * the first lot's line, so that line plans more than its lot brought. Its plan
 * alone then read as a plan for the lot; naming the shortfall beside it says
 * where the rest of the plan is owed. While the document is still being
 * worked, done < planned is work left, not a shortage: only a line the
 * receiver marked SHORTAGE, or a completed document, declares one. A line with
 * no lot keeps the plain pair, because there is no lot to attribute the rest
 * to.
 */
export function shortfallOnLot(
  line: Pick<
    DocumentLine,
    "batch_number" | "serial_number" | "expiry_date" | "discrepancy_code"
  >,
  doneQuantity: number,
  expectedQuantity: number,
  documentStatus: string,
): number {
  const namesALot =
    Boolean(line.batch_number) ||
    Boolean(line.serial_number) ||
    Boolean(line.expiry_date);
  const shortfallDeclared =
    line.discrepancy_code === "SHORTAGE" || documentStatus === "COMPLETED";
  const shortfall = expectedQuantity - doneQuantity;
  return namesALot && shortfallDeclared && shortfall > 0 ? shortfall : 0;
}
