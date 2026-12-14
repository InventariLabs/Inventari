import type { TFunction } from "i18next";
import {
  apiErrorStatus,
  extractApiError,
  extractApiErrorCode,
} from "@/lib/errors";
import { searchActionFor } from "@/lib/scan/scanSubject";

/**
 * The sentence for a failed code lookup. Past the per-minute allowance the API
 * answers 429 with a generic "try again later"; a scanner says what to do
 * right now instead. `t` is any translator; the key names its namespace.
 */
export function scanLookupError(
  error: unknown,
  fallback: string,
  t: TFunction,
): string {
  if (apiErrorStatus(error) === 429) return t("scan:tooManyScans");
  return extractApiError(error, fallback);
}

/** What the lookup said beside its refusal. */
function refusalDetail(error: unknown): {
  product_code?: unknown;
  carton?: unknown;
} {
  const body = (
    error as { response?: { data?: { detail?: unknown } } | undefined }
  )?.response?.data;
  return body?.detail && typeof body.detail === "object" ? body.detail : {};
}

/** Whether the server refused the scan because its code names a carton. */
export function isCartonCodeRefusal(error: unknown): boolean {
  return refusalDetail(error).carton === true;
}

/**
 * The code a product could be saved with when nothing recognized the scan, or
 * null when the server says no product can carry it. The server answers it
 * beside `SCAN_UNRECOGNIZED`, already normalized — a printed EAN with spaces
 * comes back as the digits the camera reads — because it owns the barcode
 * column's width and the scanner's characters; the screen must not repeat
 * that rule and drift from it.
 */
function addableProductCode(error: unknown): string | null {
  if (extractApiErrorCode(error) !== "SCAN_UNRECOGNIZED") return null;
  const code = refusalDetail(error).product_code;
  return typeof code === "string" && code.length > 0 ? code : null;
}

/**
 * Why a scan failed, as the scan page keeps it on screen: the way on when
 * nothing recognized the code — adding it as a new product, with the search
 * beside it as the second choice. `t` is any translator; the keys name their
 * namespace. `onAdd` is left out for a reader who may not create products,
 * and for a code the server says no product can carry; it receives the code
 * as the product would save it. A carton's code is on no product, so the way
 * on is the product list itself, where the reader picks what the pack holds.
 */
export function scanFailure(
  error: unknown,
  code: string,
  t: TFunction,
  navigate: (to: string) => void,
  onAdd?: (saveCode: string) => void,
): {
  code: string;
  message: string;
  onSearch?: () => void;
  /** What the second way on is called, where it is not a search. */
  searchLabel?: string;
  onAdd?: () => void;
} {
  const search = searchActionFor(
    error,
    code,
    t("scan:searchForCode"),
    navigate,
  );
  const saveCode = addableProductCode(error);
  const carton = isCartonCodeRefusal(error);
  return {
    code,
    message: scanLookupError(error, t("scan:errorScanning"), t),
    onSearch: carton ? () => navigate("/inventory/items") : search?.onClick,
    searchLabel: carton ? t("scan:chooseProduct") : undefined,
    // Only "nothing recognized this code" can be answered by making the
    // product; a refused lookup, or a code the save cannot carry, offers no
    // such claim.
    onAdd: search && saveCode && onAdd ? () => onAdd(saveCode) : undefined,
  };
}
