import { useCallback, useMemo, useState } from "react";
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
import { useShelvesOffSource } from "@/modules/warehouse/hooks/useShelvesOffSource";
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

/** The untouched blank row a new form opens with. A row with only a quantity or
 * price entered is somebody's work and stays. */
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

/** Drops untouched blank rows, once a real line arrives. */
function withoutPlaceholders(lines: ReceiptDraftLine[]): ReceiptDraftLine[] {
  return lines.filter((line) => !isPlaceholderLine(line));
}

/**
 * Every row except the untouched opening one (known by its mark: an added blank
 * looks the same). The phone lists the same rows, so none is counted unseen.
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
    // The wire sends a Decimal as text: convert here, the one door lines come
    // through, or consolidation concatenates "2" and "3" into "2.0003".
    quantity: Number(line.quantity) || 0,
    uom_id: line.uom_id ?? null,
    batch_number: line.batch_number ?? "",
    serial_number: line.serial_number ?? undefined,
    expiry_date: line.expiry_date ?? "",
    notes: line.notes ?? "",
    unit_price: line.unit_price ?? "",
    // A typed percentage: "23", not the column's "23.00".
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
 * Whether *line* folds into *kept*: same record, product or typed name, and
 * same traceability, value and module fields; two lots or prices stay two
 * lines.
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
 * A line typed by hand is made a product before a receipt is saved. Mirrors the
 * receipt types of `is_receipt` in document_types.py.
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
          // Kept for typed goods becoming a product; a line that already named
          // one now stands for other goods.
          held:
            line.product_template_id || line.item_id ? undefined : line.held,
        }
      : line,
  );
}

/**
 * The shelf of the line's record, when a pick or scan named one. A saved or
 * imported line names none, so it cannot disagree with the source.
 */
function shelfOf(line: ReceiptDraftLine): string | undefined {
  return (line.item_id && line.onHand?.location_id) || undefined;
}

/** The shelves the lines take from; a type that takes from no place has none. */
function shelvesTakenFrom(
  lines: ReceiptDraftLine[],
  requiresSource: boolean,
): string[] {
  return requiresSource ? lines.flatMap((line) => shelfOf(line) ?? []) : [];
}

export function useDocumentWorkspaceState({
  document,
  initialType,
  initialSourceLocationId,
  initialLines,
  partnersEnabled = true,
}: UseDocumentWorkspaceStateOptions) {
  const isEdit = !!document;

  // Fixed once the workspace opens, except on the issue screen, whose lines
  // name stock records under every type it offers and so survive the change.
  const [docType, setDocType] = useState<DocumentType>(
    // The contract types it as a plain string; the server sends only members.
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
  const { metaData, setMetaData } = useDocumentMetaData(document);

  const requiresTarget =
    docType === "IN" || docType === "INT" || docType === "INTERNAL_IN";
  const requiresPartner =
    (docType === "IN" || docType === "OUT") && partnersEnabled;
  // Types that take goods off a shelf name a stock record (the executor refuses
  // a line without one), so their search offers stock in the source location,
  // not the catalogue. Mirrors `requires_stock_row` in document_types.py.
  const requiresItemId =
    docType === "OUT" ||
    docType === "INTERNAL_OUT" ||
    docType === "INT" ||
    docType === "SCRAP";
  // These also ask where the goods leave from.
  const requiresSource = requiresItemId;

  const linesNameAProduct = RECEIPT_TYPES.has(docType);

  // Dispatch and scrap pull across a shelf's records, so their picker may fold
  // identical ones; a transfer moves the one record the line names.
  const splitsAcrossRecords =
    docType === "OUT" || docType === "INTERNAL_OUT" || docType === "SCRAP";

  const appendLine = useCallback((line: ReceiptDraftLine) => {
    setLines((prev) => [
      // Asking for another blank row makes the opening one a row like it.
      ...(isPlaceholderLine(line)
        ? prev.map((kept) => ({ ...kept, opening: false }))
        : withoutPlaceholders(prev)),
      line,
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
        return [...withoutPlaceholders(prev), line];
      }

      return prev.map((currentLine, index) =>
        index === existingIndex
          ? {
              ...currentLine,
              // Number() on both: a caller may hand in a quantity straight off
              // a response.
              quantity:
                Number(currentLine.quantity) + (Number(line.quantity) || 1),
              // A marker holds only when every merged piece carried it.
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

  // The phone lists only rows naming goods, so a blank row added on a wider
  // screen would block with nothing to show. The opening row (not counted) and
  // rows with anything typed stay.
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
        prev.map((line, lineIndex) =>
          lineIndex === index ? withLineUpdates(line, updates) : line,
        ),
      );
    },
    [],
  );

  const replaceLine = useCallback(
    (key: string, made: ReceiptDraftLine) =>
      setLines((prev) => withLineReplaced(prev, key, made)),
    [],
  );

  // Dispatch and scrap take from the document's source, which includes the
  // shelves below a zone, not from the shelf of the line's record.
  const { off: shelvesOffSource, waiting: shelvesWaiting } =
    useShelvesOffSource(
      shelvesTakenFrom(lines, requiresSource),
      sourceLocationId,
    );

  /**
   * Lines whose record stands off the source, shown as soon as the source
   * changes: the line still reads the other shelf's stock.
   */
  const placeErrors = useMemo(() => {
    const errors: Record<string, string> = {};
    for (const line of lines) {
      const shelf = shelfOf(line);
      if (shelf && shelvesOffSource.includes(shelf)) {
        errors[`line.${line._key}.item_id`] = "errors.recordStandsElsewhere";
      }
    }
    return errors;
  }, [lines, shelvesOffSource]);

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

    // An emptied field sends null, the wire's "clear" (backend/AGENTS.md §2b);
    // undefined would drop the key and leave the old value.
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
   * `partnerOffered`: whether the picker can offer the held partner (role,
   * active). A required field showing its placeholder validates as empty. Left
   * out or unknown, only the id is read.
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
        // A blank line lacks a product, whatever its type asks of a filled one.
        const blank = !line.item_id && !line.name.trim();
        if (requiresItemId && !line.item_id && !blank) {
          errors[`line.${line._key}.item_id`] =
            "errors.itemIdRequiredForDispatch";
          return;
        }
        const offSource = placeErrors[`line.${line._key}.item_id`];
        if (offSource) {
          errors[`line.${line._key}.item_id`] = offSource;
        } else if (shelvesWaiting.includes(shelfOf(line) ?? "")) {
          // The server has not said yet whether this shelf lies below the
          // place; sending now would save what the answer may refuse.
          errors[`line.${line._key}.item_id`] = "errors.recordPlaceChecking";
        }
        if (blank) {
          errors[`line.${line._key}.name`] = "errors.lineProductRequired";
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
      shelvesWaiting,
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

  /** Replace the lines with the server's. The import writes straight to the
   * document, and "Save" sends the whole list, so keeping the old rows would
   * delete every imported line.
   */
  const replaceLinesFrom = useCallback((source: WarehouseDocument) => {
    setLines(
      source.lines?.map(mapDocumentLineToReceiptLine) ?? [
        { _key: nextLineKey(), ...EMPTY_LINE },
      ],
    );
  }, []);

  /** Add imported lines to an unsaved document; the blank line gives way. */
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
