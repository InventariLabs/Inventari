/**
 * Map an API 4xx `detail` to a flat field/line error map, for per-field inline
 * errors.
 *
 * It reads three shapes:
 *
 * 1. Pydantic request validation (422): `[{ loc, msg, type }, ...]`
 * 2. `ValidationException` (400): `{ code, message, field? }`
 * 3. A plain string.
 *
 * The keys are those of the documents workspace validator, so API and client
 * errors merge into one state: a top-level field by its name, a line field as
 * `line.<stableKey>.<field>`, everything else as `_form`.
 *
 * `indexToKey` turns the backend's line index into the frontend's stable key.
 * An index it cannot resolve stays a number, so the error is kept.
 */

const BODY_FIELD_KEYS = new Set([
  "partner_id",
  "source_location_id",
  "target_location_id",
  "notes",
  "external_reference",
  "scheduled_date",
]);

const LINE_QUANTITY_FIELDS = new Set(["quantity", "expected_quantity"]);
const LINE_NAME_FIELDS = new Set(["name", "item_id", "product_template_id"]);
/** Line fields that keep their own name in the key. */
const LINE_OWN_FIELDS = new Set([
  "unit_price",
  "tax_rate",
  "held_quantity",
  "batch_number",
]);

type LineIndexToKey = (lineIndex: number) => string | undefined;

export function parseApiValidationErrors(
  detail: unknown,
  indexToKey: LineIndexToKey,
): Record<string, string> {
  if (Array.isArray(detail)) {
    return parseArray(detail, indexToKey);
  }
  if (detail && typeof detail === "object") {
    return parseStructured(detail as Record<string, unknown>);
  }
  if (typeof detail === "string") {
    return { _form: detail };
  }
  return {};
}

function parseArray(
  detail: unknown[],
  indexToKey: LineIndexToKey,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const entry of detail) {
    if (!entry || typeof entry !== "object") continue;
    const loc = (entry as { loc?: unknown }).loc;
    const msg = (entry as { msg?: unknown }).msg;
    if (!Array.isArray(loc) || typeof msg !== "string") continue;
    const key = mapLocToKey(loc, indexToKey);
    if (key) errors[key] = msg;
  }
  return errors;
}

function mapLocToKey(
  loc: unknown[],
  indexToKey: LineIndexToKey,
): string | null {
  // Strip leading "body".
  const path = loc[0] === "body" ? loc.slice(1) : loc;

  // [""] / ["body"] -> _form
  if (path.length === 0) return "_form";

  // ["lines"] (min_length on the array) -> _form
  if (path.length === 1 && path[0] === "lines") return "_form";

  // ["lines", i, field?]
  if (path[0] === "lines" && typeof path[1] === "number") {
    const lineIndex = path[1];
    const stableKey = indexToKey(lineIndex) ?? String(lineIndex);
    if (path.length === 2) {
      // An error of the whole line names no field, so it goes to the form.
      return "_form";
    }
    const field = String(path[2]);
    if (LINE_QUANTITY_FIELDS.has(field)) {
      return `line.${stableKey}.quantity`;
    }
    if (LINE_NAME_FIELDS.has(field)) {
      return `line.${stableKey}.name`;
    }
    if (LINE_OWN_FIELDS.has(field)) {
      return `line.${stableKey}.${field}`;
    }
    return "_form";
  }

  // Known top-level body fields -> their own key.
  if (path.length === 1 && typeof path[0] === "string") {
    if (BODY_FIELD_KEYS.has(path[0])) return path[0];
  }

  // Everything else (unknown top-level fields, nested paths) -> _form.
  return "_form";
}

function parseStructured(
  detail: Record<string, unknown>,
): Record<string, string> {
  const message = typeof detail.message === "string" ? detail.message : null;
  if (!message) return {};
  const field = typeof detail.field === "string" ? detail.field : null;
  if (field && BODY_FIELD_KEYS.has(field)) {
    return { [field]: message };
  }
  return { _form: message };
}
