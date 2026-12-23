import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatDecimalQty } from "@/utils/formatters";
import type { DocumentMetaData, SetMetaData } from "@/lib/moduleRegistry";
import {
  hasStockMarker,
  SCANNED_PRODUCT_MARKER,
  sentMetaData,
  SUMMED_STOCK_MARKER,
  withModuleValues,
  withStockMarkers,
  type ReceiptDraftLine,
} from "@/modules/warehouse/components/documentFormShared";
import { useDocumentMetaData } from "@/modules/warehouse/hooks/useDocumentMetaData";
import { reasonIsComplete } from "@/modules/shared/components/ReasonCodeField";
import type { ScrapReasonCode } from "@/modules/warehouse/reasonCodes";
import type {
  DocumentCreate,
  DocumentType,
  DocumentDiscrepancyCode,
  DocumentLineCreate,
  DocumentUpdate,
  WarehouseDocument,
} from "@/modules/warehouse/types";

/** A scrap's reason as the form holds it: the stored code, or none yet. */
function useScrapReason(document?: WarehouseDocument) {
  return useState<ScrapReasonCode | "">(
    (document?.reason_code as ScrapReasonCode | null | undefined) ?? "",
  );
}

let lineKeyCounter = 0;
function nextLineKey(): string {
  return `line-${++lineKeyCounter}-${Date.now()}`;
}

interface UseDocumentWorkspaceStateOptions {
  document?: WarehouseDocument;
  initialType?: string;
  /** The shelf a new document starts on, when it was opened from one. */
  initialSourceLocationId?: string;
  /** Lines a new document starts with — the goods a decision is about. */
  initialLines?: DocumentInitialLine[];
  /** When false (Partners module disabled) the partner field is optional. */
  partnersEnabled?: boolean;
}

const EMPTY_LINE: Omit<ReceiptDraftLine, "_key"> = {
  item_id: undefined,
  name: "",
  quantity: 1,
  uom_id: null,
  batch_number: "",
  expiry_date: "",
  notes: "",
  unit_price: "",
  tax_rate: "",
};

/**
 * The blank row a new form opens with, still untouched: no product chosen
 * and nothing typed into any other field. A row with only a quantity or a
 * price entered is somebody's work and stays.
 */
function isPlaceholderLine(line: ReceiptDraftLine): boolean {
  return (
    !line.item_id &&
    !line.product_template_id &&
    !line.name.trim() &&
    Number(line.quantity) === EMPTY_LINE.quantity &&
    !line.uom_id &&
    !line.batch_number &&
    !line.expiry_date &&
    !line.notes &&
    !line.unit_price &&
    !line.tax_rate
  );
}

/** A line has arrived: the untouched blank row it was meant to replace goes. */
function withoutPlaceholders(lines: ReceiptDraftLine[]): ReceiptDraftLine[] {
  return lines.filter((line) => !isPlaceholderLine(line));
}

/**
 * The lines the list holds: every row on it, blank ones included, except
 * the untouched row a new form opens with. A blank row somebody added looks
 * the same, so the opening one is known by its mark. The phone's list shows
 * the same rows, a half-filled one included, so that none is counted unseen.
 */
export function listedLines(lines: ReceiptDraftLine[]): ReceiptDraftLine[] {
  return lines.filter((line) => !line.opening);
}

export function listedLineCount(lines: ReceiptDraftLine[]): number {
  return listedLines(lines).length;
}

type SavedLine = WarehouseDocument["lines"][number];

/** What a new form may start its lines with: the goods a decision names. */
export type DocumentInitialLine = LineSource;

/** The lines a new form opens with: the document's own, the goods a caller
 * handed in, or one blank row. */
function startingLines(
  document: WarehouseDocument | undefined,
  initialLines: DocumentInitialLine[] | undefined,
): ReceiptDraftLine[] {
  if (document?.lines) return document.lines.map(mapDocumentLineToReceiptLine);
  if (initialLines && initialLines.length > 0) {
    return initialLines.map(mapDocumentLineToReceiptLine);
  }
  return [{ _key: nextLineKey(), ...EMPTY_LINE, opening: true }];
}

/** What a line read back from the server carries: a saved document's, or one an import read. */
type LineSource = Pick<SavedLine, "quantity"> &
  Partial<
    Pick<
      SavedLine,
      | "item_id"
      | "product_template_id"
      | "name"
      | "brand"
      | "barcode"
      | "sku"
      | "uom_id"
      | "batch_number"
      | "serial_number"
      | "expiry_date"
      | "notes"
      | "unit_price"
      | "tax_rate"
      | "meta_data"
      | "held_quantity"
      | "discrepancy_code"
      | "discrepancy_reason"
    >
  >;

function heldOf(line: LineSource): ReceiptDraftLine["held"] {
  const quantity = Number(line.held_quantity ?? 0);
  if (!(quantity > 0)) return undefined;
  return {
    quantity,
    code: line.discrepancy_code as DocumentDiscrepancyCode,
    reason: line.discrepancy_reason ?? undefined,
  };
}

/** A line whose quantity was lowered below the held part holds all of it. */
function heldPayload(line: ReceiptDraftLine): Partial<DocumentLineCreate> {
  const quantity = Math.min(line.held?.quantity ?? 0, Number(line.quantity));
  return line.held && quantity > 0
    ? {
        held_quantity: quantity,
        discrepancy_code: line.held.code,
        discrepancy_reason: line.held.reason,
      }
    : {};
}

function mapDocumentLineToReceiptLine(line: LineSource): ReceiptDraftLine {
  return {
    _key: nextLineKey(),
    item_id: line.item_id ?? undefined,
    product_template_id: line.product_template_id ?? undefined,
    name: line.name ?? "",
    brand: line.brand ?? undefined,
    barcode: line.barcode ?? undefined,
    sku: line.sku ?? undefined,
    image_url: undefined,
    // The wire carries a Decimal as text (the generated schema says
    // `quantity: string`) while a line in this module holds a number, so
    // the text has to become a number before the consolidation below adds
    // two of them — otherwise two and three come out as "2.0003". The
    // conversion belongs here, at the one door a document's lines come
    // through.
    quantity: Number(line.quantity) || 0,
    uom_id: line.uom_id ?? null,
    batch_number: line.batch_number ?? "",
    serial_number: line.serial_number ?? undefined,
    expiry_date: line.expiry_date ?? "",
    notes: line.notes ?? "",
    unit_price: line.unit_price ?? "",
    // A rate is a percentage typed by hand, not a money amount: "23", not
    // the column's "23.00".
    tax_rate: formatDecimalQty(line.tax_rate),
    // Other modules' fields ride along, or saving the draft would erase them.
    meta_data: line.meta_data ?? undefined,
    held: heldOf(line),
  };
}

function mapReceiptLineToPayload(line: ReceiptDraftLine): DocumentLineCreate {
  return {
    item_id: line.item_id || undefined,
    product_template_id: line.product_template_id || undefined,
    name: line.name || undefined,
    brand: line.brand || undefined,
    barcode: line.barcode || undefined,
    sku: line.sku || undefined,
    expected_quantity: Number(line.quantity),
    uom_id: line.uom_id ?? undefined,
    batch_number: line.batch_number || undefined,
    serial_number: line.serial_number || undefined,
    expiry_date: line.expiry_date || undefined,
    notes: line.notes || undefined,
    unit_price: line.unit_price || undefined,
    tax_rate: line.tax_rate || undefined,
    meta_data: sentMetaData(line.meta_data),
    ...heldPayload(line),
  };
}

/** *lines* with one module's values written onto the line keyed *key*. */
function withLineMetaData(
  lines: ReceiptDraftLine[],
  key: string,
  ...[module, values]: Parameters<SetMetaData>
): ReceiptDraftLine[] {
  return lines.map((line) =>
    line._key === key
      ? {
          ...line,
          opening: false,
          meta_data: withModuleValues(line.meta_data, module, values),
        }
      : line,
  );
}

function sameMetaData(a?: DocumentMetaData, b?: DocumentMetaData): boolean {
  return JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});
}

/**
 * Whether *line* folds into *kept* when the lines are consolidated: the same
 * record, product or typed name, and the same traceability, value and other
 * modules' fields — two lots, two prices or two certificates stay two lines.
 */
function consolidatesWith(kept: ReceiptDraftLine, line: ReceiptDraftLine) {
  const sameItem = line.item_id && kept.item_id === line.item_id;
  const sameTemplate =
    !line.item_id &&
    !kept.item_id &&
    line.product_template_id &&
    kept.product_template_id === line.product_template_id;
  const sameName =
    !line.item_id &&
    !kept.item_id &&
    !line.product_template_id &&
    !kept.product_template_id &&
    line.name.trim() &&
    kept.name.trim() === line.name.trim();

  if (!sameItem && !sameTemplate && !sameName) return false;

  return (
    !kept.held &&
    !line.held &&
    kept.batch_number === line.batch_number &&
    kept.expiry_date === line.expiry_date &&
    kept.unit_price === line.unit_price &&
    kept.tax_rate === line.tax_rate &&
    kept.uom_id === line.uom_id &&
    sameMetaData(kept.meta_data, line.meta_data)
  );
}

/**
 * Goods coming in go into stock as a product on the list: a line typed by
 * hand is made a product before the receipt is saved. Mirrors the receipt
 * types of `is_receipt` in document_types.py.
 */
const RECEIPT_TYPES: ReadonlySet<string> = new Set(["IN", "INTERNAL_IN"]);

/**
 * *line* with *updates* on it. What a draft holds back is of the goods it was
 * written for, so it goes when the line names other goods.
 */
function withLineUpdates(
  line: ReceiptDraftLine,
  updates: Partial<ReceiptDraftLine>,
): ReceiptDraftLine {
  const next = { ...line, ...updates, opening: false };
  const sameGoods =
    next.product_template_id === line.product_template_id &&
    next.item_id === line.item_id;
  return sameGoods ? next : { ...next, held: undefined };
}

/** A line made a product takes the typed line's place and keeps its price. */
function withLineReplaced(
  lines: ReceiptDraftLine[],
  key: string,
  made: ReceiptDraftLine,
): ReceiptDraftLine[] {
  return lines.map((line) =>
    line._key === key
      ? {
          ...made,
          _key: key,
          unit_price: line.unit_price,
          tax_rate: line.tax_rate,
          // Kept for goods typed by hand that now get their product; a line
          // that named a product before stands for other goods now.
          held:
            line.product_template_id || line.item_id ? undefined : line.held,
        }
      : line,
  );
}

/**
 * The line with the source place it was picked under, when it names the
 * shelf its stock stands on; any other line as it is.
 */
function stampedWith(line: ReceiptDraftLine, source: string): ReceiptDraftLine {
  return line.onHand?.location_id ? { ...line, pickedUnder: source } : line;
}

/**
 * True when the line's record stands on a shelf other than *source*.
 *
 * A dispatch or a scrap takes its product from the document's source, not
 * from the shelf of the record its line names: a line picked on one shelf
 * and kept after the place changed showed that shelf's stock while the
 * movement emptied the other. A line whose shelf is unknown (a saved or
 * imported one) is nobody's disagreement, and neither is one picked under
 * the source it still has — a zone's search offers the shelves below it.
 */
function standsOffSource(line: ReceiptDraftLine, source: string): boolean {
  const shelf = line.onHand?.location_id;
  if (!line.item_id || !shelf || !source) return false;
  return shelf !== source && line.pickedUnder !== source;
}

export function useDocumentWorkspaceState({
  document,
  initialType,
  initialSourceLocationId,
  initialLines,
  partnersEnabled = true,
}: UseDocumentWorkspaceStateOptions) {
  const isEdit = !!document;

  // The type is chosen before the workspace opens (the "New document" menu)
  // and never changes inside it — except on the issue screen, which asks what
  // the goods are for and picks the type from the answer. Its lines name
  // stock records under every type it offers, so they survive the change.
  const [docType, setDocType] = useState<DocumentType>(
    // The contract types a document's type as a plain string; the server only sends the members.
    (document?.type ?? initialType ?? "IN") as DocumentType,
  );
  const [partnerId, setPartnerId] = useState(document?.partner_id ?? "");
  const [sourceLocationId, setSourceLocationId] = useState(
    document?.source_location_id ?? initialSourceLocationId ?? "",
  );
  const [targetLocationId, setTargetLocationId] = useState(
    document?.target_location_id ?? "",
  );
  const [scheduledDate, setScheduledDate] = useState(
    document?.scheduled_date ?? "",
  );
  const [notes, setNotes] = useState(document?.notes ?? "");
  const [reasonCode, setReasonCode] = useScrapReason(document);
  const [externalReference, setExternalReference] = useState(
    document?.external_reference ?? "",
  );
  const [lines, setLines] = useState<ReceiptDraftLine[]>(() =>
    startingLines(document, initialLines),
  );
  // The source as the setters below read it: a row is stamped with the place
  // its search was narrowed to when it lands on a line.
  const sourceAtPick = useRef(sourceLocationId);
  useEffect(() => {
    sourceAtPick.current = sourceLocationId;
  }, [sourceLocationId]);
  const { metaData, setMetaData } = useDocumentMetaData(document);

  const requiresTarget =
    docType === "IN" || docType === "INT" || docType === "INTERNAL_IN";
  const requiresPartner =
    (docType === "IN" || docType === "OUT") && partnersEnabled;
  // Anything that takes goods off a shelf names a specific record — the
  // stock executor moves stock by record and refuses a line without one.
  // These are the types whose line search offers the stock standing in the
  // source location rather than the product catalogue. Transfer and scrap
  // were missing: their search answered with catalogue entries, so the form
  // produced documents their own executors could not carry out — a transfer
  // that refused at the last step, and a scrap that quietly moved nothing
  // and closed as done. Mirrors `requires_stock_row` in document_types.py.
  const requiresItemId =
    docType === "OUT" ||
    docType === "INTERNAL_OUT" ||
    docType === "INT" ||
    docType === "SCRAP";
  // The record stands somewhere, so the same types ask where it leaves from.
  const requiresSource = requiresItemId;

  const linesNameAProduct = RECEIPT_TYPES.has(docType);

  // A dispatch and a scrap pull across the records on a shelf, so their
  // picker may fold identical records into one row. A transfer moves the
  // single record the line names and would leave its twin behind.
  const splitsAcrossRecords =
    docType === "OUT" || docType === "INTERNAL_OUT" || docType === "SCRAP";

  const appendLine = useCallback((line: ReceiptDraftLine) => {
    setLines((prev) => [
      // Asking for another blank row makes the opening one a row like it.
      ...(isPlaceholderLine(line)
        ? prev.map((kept) => ({ ...kept, opening: false }))
        : withoutPlaceholders(prev)),
      stampedWith(line, sourceAtPick.current),
    ]);
  }, []);

  const addOrIncrementLine = useCallback((line: ReceiptDraftLine) => {
    setLines((prev) => {
      const existingIndex = prev.findIndex((c) => {
        if (line.item_id && c.item_id === line.item_id) return true;
        if (
          !line.item_id &&
          !c.item_id &&
          line.product_template_id &&
          c.product_template_id === line.product_template_id &&
          c.batch_number === line.batch_number &&
          c.expiry_date === line.expiry_date &&
          c.unit_price === line.unit_price &&
          c.tax_rate === line.tax_rate &&
          c.uom_id === line.uom_id
        ) {
          return true;
        }
        return false;
      });

      if (existingIndex < 0) {
        return [
          ...withoutPlaceholders(prev),
          stampedWith(line, sourceAtPick.current),
        ];
      }

      return prev.map((currentLine, index) =>
        index === existingIndex
          ? {
              ...currentLine,
              // Both sides through Number(): the line in state came from
              // the door above, but a caller may hand this one a quantity
              // straight off a response of its own.
              quantity:
                Number(currentLine.quantity) + (Number(line.quantity) || 1),
              // A marker holds only when every piece merged into the line
              // carried it: a later picked row or scan does not keep the
              // line an unpicked scan or a summed row it stopped being.
              meta_data: withStockMarkers(currentLine.meta_data, {
                scanned_product:
                  hasStockMarker(
                    currentLine.meta_data,
                    SCANNED_PRODUCT_MARKER,
                  ) && hasStockMarker(line.meta_data, SCANNED_PRODUCT_MARKER),
                merged_stock_row:
                  hasStockMarker(currentLine.meta_data, SUMMED_STOCK_MARKER) &&
                  hasStockMarker(line.meta_data, SUMMED_STOCK_MARKER),
              }),
            }
          : currentLine,
      );
    });
  }, []);

  const addEmptyLine = useCallback(() => {
    appendLine({ _key: nextLineKey(), ...EMPTY_LINE });
  }, [appendLine]);

  const removeLine = useCallback((index: number) => {
    setLines((prev) => prev.filter((_, lineIndex) => lineIndex !== index));
  }, []);

  // The phone lists only rows with goods named, so a blank row added on a
  // wider screen would count and block with nothing on screen to show it.
  // The opening row stays: it is not counted, and a wider screen shows it again.
  // A row with a quantity, a note or a price typed in is work, and stays too.
  const removeBlankLines = useCallback(() => {
    setLines((prev) => {
      const kept = prev.filter(
        (line) => line.opening || !isPlaceholderLine(line),
      );
      return kept.length === prev.length ? prev : kept;
    });
  }, []);

  const setLineMetaData = useCallback(
    (key: string, ...change: Parameters<SetMetaData>) =>
      setLines((prev) => withLineMetaData(prev, key, ...change)),
    [],
  );

  const updateLine = useCallback(
    (index: number, updates: Partial<ReceiptDraftLine>) => {
      setLines((prev) =>
        prev.map((line, lineIndex) => {
          if (lineIndex !== index) return line;
          const next = withLineUpdates(line, updates);
          // A new row picked into the line is picked under today's source.
          return "onHand" in updates
            ? stampedWith(next, sourceAtPick.current)
            : next;
        }),
      );
    },
    [],
  );

  const replaceLine = useCallback(
    (key: string, made: ReceiptDraftLine) =>
      setLines((prev) =>
        withLineReplaced(prev, key, stampedWith(made, sourceAtPick.current)),
      ),
    [],
  );

  /**
   * The lines whose record stands off the source, each under its line's
   * record field. Shown as soon as the place changes, not after a press:
   * the line went on reading the other shelf's stock.
   */
  const placeErrors = useMemo(() => {
    const errors: Record<string, string> = {};
    if (!requiresSource) return errors;
    for (const line of lines) {
      if (standsOffSource(line, sourceLocationId)) {
        errors[`line.${line._key}.item_id`] = "errors.recordStandsElsewhere";
      }
    }
    return errors;
  }, [lines, requiresSource, sourceLocationId]);

  const toCreatePayload = useCallback((): DocumentCreate => {
    const cleanLines = lines.map(mapReceiptLineToPayload);

    return {
      type: docType,
      partner_id: partnerId || undefined,
      source_location_id: sourceLocationId || undefined,
      target_location_id: targetLocationId || undefined,
      scheduled_date: scheduledDate || undefined,
      lines: cleanLines,
      notes: notes || undefined,
      external_reference: externalReference || undefined,
      meta_data: sentMetaData(metaData),
      ...(docType === "SCRAP" && reasonCode ? { reason_code: reasonCode } : {}),
    };
  }, [
    docType,
    externalReference,
    lines,
    metaData,
    notes,
    reasonCode,
    partnerId,
    scheduledDate,
    sourceLocationId,
    targetLocationId,
  ]);

  const toUpdatePayload = useCallback((): DocumentUpdate => {
    const cleanLines = lines.map(mapReceiptLineToPayload);

    // An empty field the user emptied is a clearing instruction, and a null
    // is how the wire spells one (backend/AGENTS.md §2b). Turning it into
    // undefined dropped the key, so the save answered "updated" over a value
    // that never changed.
    return {
      partner_id: partnerId || null,
      source_location_id: sourceLocationId || null,
      target_location_id: targetLocationId || null,
      scheduled_date: scheduledDate || null,
      notes: notes || null,
      external_reference: externalReference || null,
      meta_data: metaData,
      lines: cleanLines,
      ...(docType === "SCRAP" ? { reason_code: reasonCode || null } : {}),
    };
  }, [
    docType,
    externalReference,
    lines,
    metaData,
    notes,
    reasonCode,
    partnerId,
    scheduledDate,
    sourceLocationId,
    targetLocationId,
  ]);

  /**
   * `partnerOffered` is whether the picker can offer the partner held — the
   * role set and the active flag. A required field holding one it cannot
   * offer shows its placeholder, and validation has to call it empty the way
   * the reader sees it, not the way the state does. Left out (or while still
   * unknown) the check reads the id alone.
   */
  const validateForm = useCallback(
    (partnerOffered?: boolean): Record<string, string> => {
      const errors: Record<string, string> = {};

      const partnerMissing = !partnerId || partnerOffered === false;
      if (requiresPartner && partnerMissing) {
        errors.partner_id = "errors.partnerRequired";
      }
      if (requiresSource && !sourceLocationId) {
        errors.source_location_id = "errors.sourceLocationRequired";
      }
      if (requiresTarget && !targetLocationId) {
        errors.target_location_id = "errors.targetLocationRequired";
      }
      if (docType === "SCRAP" && !reasonIsComplete(reasonCode, notes)) {
        errors.reason_code = "reasons.codeRequired";
      }

      lines.forEach((line) => {
        if (requiresItemId && !line.item_id) {
          errors[`line.${line._key}.item_id`] =
            "errors.itemIdRequiredForDispatch";
          return;
        }
        const offSource = placeErrors[`line.${line._key}.item_id`];
        if (offSource) {
          errors[`line.${line._key}.item_id`] = offSource;
        }
        if (!line.item_id && !line.name.trim()) {
          errors[`line.${line._key}.name`] = "errors.lineNameRequired";
        } else if (
          linesNameAProduct &&
          !line.item_id &&
          !line.product_template_id
        ) {
          errors[`line.${line._key}.name`] = "errors.lineNeedsProduct";
        }
        // the server rejects a line of zero — say so on the field the
        // reader has to fix, instead of after a round trip and a toast.
        if (!(Number(line.quantity) > 0)) {
          errors[`line.${line._key}.quantity`] = "errors.lineQuantityPositive";
        }
      });

      return errors;
    },
    [
      docType,
      lines,
      linesNameAProduct,
      notes,
      partnerId,
      placeErrors,
      reasonCode,
      requiresItemId,
      requiresPartner,
      requiresSource,
      requiresTarget,
      sourceLocationId,
      targetLocationId,
    ],
  );

  const consolidateLines = useCallback(() => {
    setLines((prev) => {
      const consolidated: ReceiptDraftLine[] = [];

      for (const line of prev) {
        if (!line.name.trim() && !line.item_id && !line.product_template_id) {
          consolidated.push(line);
          continue;
        }

        const existingIndex = consolidated.findIndex((kept) =>
          consolidatesWith(kept, line),
        );

        if (existingIndex >= 0) {
          consolidated[existingIndex] = {
            ...consolidated[existingIndex],
            quantity:
              Number(consolidated[existingIndex].quantity) +
              Number(line.quantity),
            notes:
              [consolidated[existingIndex].notes, line.notes]
                .filter(Boolean)
                .join("; ") || "",
          };
        } else {
          consolidated.push(line);
        }
      }

      return consolidated;
    });
  }, []);

  /** Take the lines the server has now, discarding the ones on screen.
   *
   * The line import writes straight to the document, beside this form. The
   * form went on showing the lines it opened with — and saving sends the
   * whole list, so "Save" after an import deleted every imported line and
   * put the one stale row back. Reloading is the only reading of "Save"
   * that does not lose work somebody just did.
   */
  const replaceLinesFrom = useCallback((source: WarehouseDocument) => {
    setLines(
      source.lines?.map(mapDocumentLineToReceiptLine) ?? [
        { _key: nextLineKey(), ...EMPTY_LINE },
      ],
    );
  }, []);

  /** Add the lines an import read for a document not saved yet.
   *
   * They join the lines already typed; the blank line the form opens with
   * gives way, or every import would start with an empty row to delete.
   */
  const appendImportedLines = useCallback((imported: LineSource[]) => {
    setLines((prev) => [
      ...prev.filter(
        (line) =>
          !!line.item_id || !!line.name.trim() || !!line.barcode?.trim(),
      ),
      ...imported.map(mapDocumentLineToReceiptLine),
    ]);
  }, []);

  return {
    isEdit,
    docType,
    partnerId,
    sourceLocationId,
    targetLocationId,
    scheduledDate,
    notes,
    scrapReason: { code: reasonCode, setCode: setReasonCode },
    externalReference,
    lines,
    metaData,
    setMetaData,
    setLineMetaData,
    requiresSource,
    requiresTarget,
    requiresPartner,
    requiresItemId,
    placeErrors,
    splitsAcrossRecords,
    linesNameAProduct,
    replaceLine,
    setDocType,
    hasLines: lines.length > 0,
    setPartnerId,
    setSourceLocationId,
    setTargetLocationId,
    setScheduledDate,
    setNotes,
    setExternalReference,
    appendLine,
    addOrIncrementLine,
    replaceLinesFrom,
    appendImportedLines,
    consolidateLines,
    addEmptyLine,
    removeLine,
    removeBlankLines,
    updateLine,
    toCreatePayload,
    toUpdatePayload,
    validateForm,
  };
}

export type DocumentWorkspace = ReturnType<typeof useDocumentWorkspaceState>;
