import type { TFunction } from "i18next";
import { apiErrorStatus, extractApiError } from "@/lib/errors";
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

/**
 * Why a scan failed, as the scan page keeps it on screen: the way on when
 * nothing recognized the code — adding it as a new product, with the search
 * beside it as the second choice. `t` is any translator; the keys name their
 * namespace. `onAdd` is left out for a reader who may not create products.
 */
export function scanFailure(
  error: unknown,
  code: string,
  t: TFunction,
  navigate: (to: string) => void,
  onAdd?: () => void,
): {
  code: string;
  message: string;
  onSearch?: () => void;
  onAdd?: () => void;
} {
  const search = searchActionFor(
    error,
    code,
    t("scan:searchForCode"),
    navigate,
  );
  return {
    code,
    message: scanLookupError(error, t("scan:errorScanning"), t),
    onSearch: search?.onClick,
    // Only "nothing recognized this code" can be answered by making the
    // product; a refused or failed lookup offers no such claim.
    onAdd: search ? onAdd : undefined,
  };
}
