import type { AxiosRequestConfig } from "axios";
import { extractApiErrorCode } from "@/lib/errors";

/**
 * The copy an edit was made on, sent as `If-Match`. A product and a warehouse
 * document carry `version`, the number of their last write, which the API
 * also sends as the ETag; an edit naming a version the record has moved past
 * is refused with 409 `EDIT_CONFLICT` and writes nothing. Without a version
 * the request carries no header and is applied whatever changed meanwhile.
 */
export function ifMatch(version?: number): AxiosRequestConfig | undefined {
  return version === undefined
    ? undefined
    : { headers: { "If-Match": `"${version}"` } };
}

/** The refusal of an edit made on a copy somebody has saved over since. */
export function isEditConflict(error: unknown): boolean {
  return extractApiErrorCode(error) === "EDIT_CONFLICT";
}
