import { extractApiErrorCode } from "@/lib/errors";
import type { LabelScanView } from "@/types";

/**
 * What the scan registry decided a code is. It resolves label codes, product
 * barcodes, location codes, document numbers, and any of those wrapped in a
 * `?code=` URL. A screen must not decide this itself: it would know one kind
 * and answer "not found" to the others.
 */
export type ScanSubjectKind =
  | "product"
  | "blankLabel"
  | "archived"
  | "storage"
  | "archivedLocation"
  | "document";

/** Static keys, because the i18n gate cannot see a template literal and would
 *  report the keys as unused. */
export const ELSEWHERE_KEY: Record<ScanSubjectKind, string> = {
  product: "elsewhere.product",
  blankLabel: "elsewhere.blankLabel",
  archived: "elsewhere.archived",
  storage: "elsewhere.storage",
  archivedLocation: "elsewhere.archivedLocation",
  document: "elsewhere.document",
};

export interface ScanSubject {
  kind: ScanSubjectKind;
  /** What to call the thing when telling the reader what they scanned. */
  name: string;
  /** The route that handles this kind, with the scanned code preserved. */
  target: string;
}

//: The shape of a label's short code: a prefix, a hyphen, a body. The hyphen
//: tells it from a plain barcode, which is only digits. The rule itself lives
//: in `backend/app/core/label_codes.py`.
const LABEL_CODE_SHAPE = /^[A-Z0-9]{1,12}-[A-Z0-9]{1,12}$/;

/** Whether a scanned code is a printed label rather than a product's code. */
export function isLabelCode(code: string): boolean {
  return LABEL_CODE_SHAPE.test(code);
}

/** Where a scanned document opens, and in which mode. */
export function documentScanTarget(result: LabelScanView): string | null {
  if (result.action !== "open_document" || !result.document) return null;
  const { id, type } = result.document;
  if (result.document_mode === "continue")
    return type === "CORRECTION"
      ? `/warehouse/documents/${id}`
      : `/warehouse/documents/${id}#edit`;
  if (result.document_mode === "execute") {
    if (type === "IN" || type === "INTERNAL_IN")
      return `/warehouse/documents/${id}#receive`;
    if (type === "OUT" || type === "INT" || type === "INTERNAL_OUT")
      return `/warehouse/documents/${id}#pick`;
    return `/warehouse/documents/${id}#execute`;
  }
  return `/warehouse/documents/${id}`;
}

export function scanSubjectKind(result: LabelScanView): ScanSubjectKind {
  switch (result.action) {
    case "open_document":
      return "document";
    case "set_storage_context":
      return "storage";
    case "show_archived_info":
      // An archived place is named as a place, not as an archived product.
      return result.location ? "archivedLocation" : "archived";
    case "show_quick_add":
      return result.stock_summary?.template ? "product" : "blankLabel";
    default:
      return "product";
  }
}

/**
 * The thing that was scanned, named and addressed. `target` is where the code
 * is handled, not only where its record lives: the product scanner takes
 * `?code=` and replays the whole flow, so nobody has to scan twice.
 */
export function scanSubject(
  result: LabelScanView,
  scannedCode: string,
): ScanSubject {
  const kind = scanSubjectKind(result);
  const code = encodeURIComponent(scannedCode);
  switch (kind) {
    case "document":
      return {
        kind,
        name: result.document?.number ?? result.label_code,
        target: documentScanTarget(result) ?? `/warehouse`,
      };
    case "storage":
    case "archivedLocation":
      return {
        kind,
        name: result.location?.name ?? result.label_code,
        target: result.location
          ? `/inventory/locations/${result.location.id}`
          : `/scan?code=${code}`,
      };
    case "archived":
      return {
        kind,
        name: result.item?.name ?? result.label_code,
        target: `/scan?code=${code}`,
      };
    case "blankLabel":
      return { kind, name: result.label_code, target: `/scan?code=${code}` };
    default:
      return {
        kind,
        name:
          result.stock_summary?.template?.name ??
          result.item?.name ??
          // The server sends the product's name beside a catalogue key.
          result.message_params?.product ??
          result.label_code,
        target: `/scan?code=${code}`,
      };
  }
}

/**
 * Where a code that nothing recognized can still be looked for: the product
 * list, with the code in its search box.
 */
export function searchForCodeTarget(code: string): string {
  return `/inventory/items?search=${encodeURIComponent(code)}`;
}

/**
 * The toast action for a scan error: the search, when nothing recognized the
 * code, and nothing for any other failure.
 */
export function searchActionFor(
  error: unknown,
  code: string,
  label: string,
  navigate: (to: string) => void,
): { label: string; onClick: () => void } | undefined {
  if (extractApiErrorCode(error) !== "SCAN_UNRECOGNIZED") return undefined;
  return { label, onClick: () => navigate(searchForCodeTarget(code)) };
}
