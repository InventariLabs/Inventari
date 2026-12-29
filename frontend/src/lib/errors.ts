import axios from "axios";
import i18n from "@/i18n/config";

interface ApiErrorDetail {
  code: string;
  message: string;
  field?: string;
}

/**
 * The human-readable message of an API error response. `detail` may be a
 * string, an object, or FastAPI's array of {loc, msg, type}, of which the first
 * message is returned; for per-field mapping use parseApiValidationErrors from
 * lib/validationErrors.
 */
export function extractApiError(
  error: unknown,
  fallback: string,
  /**
   * The reader's names for the fields a 422 can speak about, by API key: "Must
   * be greater than or equal to 10" then leads with the field that failed.
   */
  fieldNames?: Record<string, string>,
): string {
  const readable = readableErrorMessage(error);
  if (readable) {
    return readable;
  }
  // A request nothing answered is an outage, not the failure the caller's
  // fallback names: the same sentence the full-page screen and the lists give.
  if (isUnreachableError(error)) {
    return i18n.t("common:errors.backendUnavailableTitle");
  }
  if (axios.isAxiosError(error)) {
    // A 5xx `detail` is written for the logs (an exception message, a stack
    // summary), so the reader gets the fallback. A business rule speaks through
    // a 4xx (backend/AGENTS.md §3, "Error Handling Rules"), whose detail is a
    // translated sentence meant to be read.
    if ((error.response?.status ?? 0) >= 500) {
      return aiSetupRefusal(error) ?? fallback;
    }

    const detail = error.response?.data?.detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      // One entry per failing field. The server translates the message (see
      // `extractFieldValidationError` for the exception); the field's API key
      // (`storage_location_id`) is no word for a reader, so it is left out
      // unless the caller named the field.
      const first = detail[0];
      if (first && typeof first === "object" && "msg" in first) {
        const msg = (first as { msg: unknown }).msg;
        if (typeof msg === "string") {
          const loc = (first as { loc?: unknown }).loc;
          const key = Array.isArray(loc) ? String(loc[loc.length - 1]) : "";
          const name = fieldNames?.[key];
          return name ? `${name}: ${msg}` : msg;
        }
      }
      return fallback;
    }
    if (typeof detail === "object" && detail !== null && "message" in detail) {
      return (detail as ApiErrorDetail).message;
    }
    return error.response?.data?.message || fallback;
  }
  return fallback;
}

/**
 * The sentence of a 503 about the organization's AI connection (none chosen, a
 * rejected key, an unreachable model). It is in the reader's language and names
 * what to fix; a screen's own fallback would blame the photograph or the text.
 */
function aiSetupRefusal(error: unknown): string | null {
  if (!axios.isAxiosError(error) || error.response?.status !== 503) return null;
  if (!/^(LLM_|VISION_AI_)/.test(extractApiErrorCode(error) ?? "")) {
    return null;
  }
  const detail = error.response.data?.detail as ApiErrorDetail | undefined;
  return detail?.message || null;
}

/**
 * A failure whose message was composed for the reader, in their language, so
 * `extractApiError` shows it; a raw `Error.message` is meant for the log. It is
 * how an operation that answered `200` while doing nothing ("every selected
 * asset is still checked out") reaches a dialog that only awaits a promise.
 */
export class ReadableError extends Error {}

/**
 * The session is over and the sign-in form follows. Carries a sentence for the
 * toast of the waiting request and the server's status, by which the auth store
 * and the API client tell "the server refused" from "the server went quiet".
 */
export class SessionEndedError extends ReadableError {
  readonly status = 401;
}

/**
 * The sentence for a step that ran after the main write had already landed (a
 * photo going up after the create). An ended session's own sentence says the
 * work was not saved, and would send the reader to make a duplicate, so the
 * fallback stands in for it; any other failure reads as usual.
 */
export function followUpError(error: unknown, fallback: string): string {
  return error instanceof SessionEndedError
    ? fallback
    : extractApiError(error, fallback);
}

/** The sentence a `ReadableError` carries, or null for anything else. */
export function readableErrorMessage(error: unknown): string | null {
  // ui-pattern: error-message-as-copy — this class exists to mark a message
  // that was composed for the reader rather than for the log, and something
  // has to be allowed to unwrap it
  return error instanceof ReadableError && error.message ? error.message : null;
}

/**
 * What a failed request was answered with. Read off the shape, so an error that
 * was rewrapped without axios's mark still tells its status and detail.
 */
function answerOf(
  error: unknown,
): { status?: number; data?: unknown } | undefined {
  return (error as { response?: { status?: number; data?: unknown } } | null)
    ?.response;
}

/**
 * HTTP status of a failed request, or null when it got no answer (network,
 * cancellation) or is not an API error. For screens that must tell "you may
 * not" from "it broke".
 */
export function apiErrorStatus(error: unknown): number | null {
  if (error instanceof SessionEndedError) return error.status;
  return answerOf(error)?.status ?? null;
}

/**
 * The request never got an answer: the server is down, the network dropped, a
 * proxy swallowed it. A cancelled request does not count.
 *
 * A reverse proxy in front of a stopped backend answers 502, 503 or 504 with
 * its own page, which is the same outage. The application's own 503 (a feature
 * that is not configured) carries a `detail` and stays an answer.
 */
export function isUnreachableError(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  if (!error.response) return error.code !== axios.AxiosError.ERR_CANCELED;
  const { status, data } = error.response;
  return (
    (status === 502 || status === 503 || status === 504) &&
    !(typeof data === "object" && data !== null && "detail" in data)
  );
}

/**
 * The server answered and refused: a 4xx.
 *
 * A refusal is final, and the only way on is the sign-in form. Anything else (a
 * 5xx, a proxy error, no answer) leaves a credential that may be good again
 * when the server returns; dropping it would sign the reader out for an outage.
 *
 * Shared by the auth store (does a failed session check end the session?) and
 * the API client (does a failed silent refresh drop the token?), so the two
 * cannot read the same failure differently.
 */
export function isServerRefusal(error: unknown): boolean {
  const status = apiErrorStatus(error);
  return status !== null && status >= 400 && status < 500;
}

/**
 * Whether a failed check or save condemns the link it was made with. A 4xx is
 * the server refusing this token, except a 429, which refuses the pace of the
 * requests from this address and says nothing about the link.
 */
export function refusesTheLink(error: unknown): boolean {
  return isServerRefusal(error) && apiErrorStatus(error) !== 429;
}

/**
 * The `detail` of a refused request as the server sent it, or undefined. For a
 * caller that reads a shape of its own; a sentence or a code has its own reader
 * here.
 */
export function extractApiErrorDetail(error: unknown): unknown {
  const body = answerOf(error)?.data;
  if (!body || typeof body !== "object") return undefined;
  return (body as { detail?: unknown }).detail;
}

/**
 * A named string field of a structured error `detail` (e.g. the `product` of
 * CORRECTION_ITEM_MISSING), or null when the error or the field is absent.
 */
export function extractApiErrorField(
  error: unknown,
  field: string,
): string | null {
  const detail = extractApiErrorDetail(error);
  if (!detail || typeof detail !== "object") return null;
  const value = (detail as Record<string, unknown>)[field];
  return typeof value === "string" ? value : null;
}

/**
 * A named list of rows of a structured error `detail` (e.g. the
 * `over_cap_items` a stock take refuses to post on). Null when the error or
 * the list is absent, so a caller can tell "the server named the offending
 * rows" from "something else broke".
 */
export function extractApiErrorRows(
  error: unknown,
  field: string,
): Record<string, unknown>[] | null {
  const detail = extractApiErrorDetail(error);
  if (!detail || typeof detail !== "object") return null;
  const value = (detail as Record<string, unknown>)[field];
  if (!Array.isArray(value)) return null;
  return value.filter(
    (row): row is Record<string, unknown> =>
      typeof row === "object" && row !== null,
  );
}

/**
 * Message a FastAPI 422 attributed to a single named body field, or null, for
 * forms with a handful of named fields and no line structure
 * (`parseApiValidationErrors` handles those with one).
 *
 * The message is the server's own sentence, in the reader's language except for
 * a rule its catalogue does not carry, which keeps pydantic's English. A form
 * that knows the rule should check it before sending and use its own catalogue.
 */
export function extractFieldValidationError(
  error: unknown,
  field: string,
): string | null {
  const detail = extractApiErrorDetail(error);
  if (!Array.isArray(detail)) return null;
  for (const entry of detail) {
    if (!entry || typeof entry !== "object") continue;
    const loc = (entry as { loc?: unknown }).loc;
    const msg = (entry as { msg?: unknown }).msg;
    if (!Array.isArray(loc) || typeof msg !== "string") continue;
    if (loc[loc.length - 1] === field) return msg;
  }
  return null;
}

/**
 * The structured error `code` (e.g. "APPROVAL_REQUIRED") of an API error
 * response, or null when it carries none.
 */
export function extractApiErrorCode(error: unknown): string | null {
  if (!axios.isAxiosError(error)) return null;
  const body = error.response?.data as unknown;
  if (body && typeof body === "object") {
    const detail = (body as { detail?: unknown }).detail;
    if (detail && typeof detail === "object" && "code" in detail) {
      const code = (detail as { code: unknown }).code;
      return typeof code === "string" ? code : null;
    }
    const code = (body as { code?: unknown }).code;
    return typeof code === "string" ? code : null;
  }
  return null;
}

/**
 * A 422 the address caused: the server validates a path parameter before it
 * looks anything up, so a broken id never reaches the 404 but comes back as a
 * validation error whose `loc` starts at "path". A 422 about the body does not
 * count.
 */
function isPathParameterRejection(
  error: unknown,
  places: readonly string[] = ["path"],
): boolean {
  if (!axios.isAxiosError(error) || error.response?.status !== 422)
    return false;
  const detail = (error.response?.data as { detail?: unknown } | undefined)
    ?.detail;
  if (!Array.isArray(detail)) return false;
  return detail.some((entry) => {
    const loc = (entry as { loc?: unknown } | null)?.loc;
    return Array.isArray(loc) && places.includes(String(loc[0]));
  });
}

/**
 * Whether a failed request means "this does not exist" rather than "we could
 * not ask". Detail screens must not render their not-found state for every
 * failure: a dropped connection deserves a retry.
 *
 * Besides a 404 that is an id the server would not even read: chat clients and
 * mail readers cut the UUIDs in these addresses, and repeating the request
 * could only be refused again.
 */
export function isNotFoundError(error: unknown): boolean {
  if (isPathParameterRejection(error)) return true;
  return axios.isAxiosError(error) && error.response?.status === 404;
}

/**
 * A 422 on an identifier the address named, read by the server from the path
 * or, for a screen that asks a list "which of these ids", from the query. What
 * the address names is not there; the request did not fail.
 */
export function isIdentifierRejection(error: unknown): boolean {
  return isPathParameterRejection(error, ["path", "query"]);
}

/**
 * A 403. The server understood the request and will refuse it as often as it is
 * sent, so a screen should neither offer "Try again" nor read the refusal as an
 * empty list.
 */
export function isForbiddenError(error: unknown): boolean {
  return axios.isAxiosError(error) && error.response?.status === 403;
}

/**
 * Every one of these errors is a refusal; an empty list is not. A screen that
 * draws one failure state over several requests offers its retry unless this
 * holds: one that failed for another reason is still worth asking again.
 */
export function allForbidden(errors: readonly unknown[]): boolean {
  return errors.length > 0 && errors.every(isForbiddenError);
}

/**
 * Retry policy for React Query. A 4xx is an answer, so it is not asked again;
 * server errors and failures with no response get a second attempt.
 */
export function shouldRetryQuery(
  failureCount: number,
  error: unknown,
): boolean {
  if (isServerRefusal(error)) return false;
  return failureCount < 1;
}
