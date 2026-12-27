import { categoryLabel, unitLabel } from "@/lib/i18nHelpers";
import { formatQuantityLocalized, partialPackage } from "@/module-sdk";
import {
  formatDate,
  formatDateTime,
  formatMoney,
  formatQuantityLocale,
  formatUnitPrice,
} from "@/utils/formatters";
import type { TranslateFn } from "@/types/i18n";
import type { UomCategory } from "@/types";
import { findUomBySymbol, quotedPrice } from "@/modules/shared/lib/priceRate";

/** One leaf that moved, named by the path it sits at. */
export interface AuditChange {
  /** Dotted path inside the snapshot, e.g. `meta_data.nutrition.fat`. */
  path: string;
  /** How it read before — null for a CREATE, which has no before. */
  from: string | null;
  to: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A date or a timestamp, written the way the backend writes them.
 *
 * Deliberately narrow: `2026` parses as a date and is a number, and
 * `2026-09` is a period, not a day somebody picked. `Date.parse` has to
 * agree as well — the pattern alone accepts `2026-13-45`.
 */
const ISO_DATE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** A code the backend chose — `ALL`, `STORAGE`, `PENDING_RETRY`. */
const ENUM_CODE_PATTERN = /^[A-Z][A-Z0-9_]*$/;

/**
 * A decimal the database serialised as text — `2.000`, `-0.500`.
 *
 * A Decimal column crosses the wire as a string, so the journal printed half
 * a row in the reader's numbers (`0`) and half in the store's scale
 * (`2.000`). A whole number arrives as a JSON number, which keeps its own
 * branch; this one catches what the scale added.
 */
const DECIMAL_STRING_PATTERN = /^-?\d+\.\d+$/;

/**
 * How deep the walk goes before a value is printed whole.
 *
 * A product's `meta_data` from a food database nests three levels, and past
 * that a path stops being something a reader can hold in their head.
 */
const MAX_DEPTH = 4;

/**
 * The keys a snapshot uses to say which record it is about.
 *
 * Most records are known by a name. A document and a purchase order are known
 * by their number and write it under `number`, never under `name`. The Target
 * column takes the first one present, so that key is not also a change line. A
 * snapshot carrying both — an order link entry names the customer and the
 * order — keeps the other key in the Details column, where it still says
 * which order was received or withdrawn.
 */
const IDENTITY_KEYS = ["name", "number"] as const;

/** A document is named by its number: a `name` in its entry is the product
 *  the entry is about, a change line like any other. */
const DOCUMENT_IDENTITY_KEYS = ["number", "name"] as const;

/**
 * The key a product entry names the owning module under. It says which kind of
 * record the Target column shows, so it is not also a change line.
 */
const OWNER_MODULE_KEY = "module_name";

/**
 * The key an update's snapshot uses to say which fields moved.
 *
 * The list is written in field names, not values — `fields: ["brand"]` —
 * so its elements read through the same catalogue the change lines' keys do:
 * a writer that named the field, the reader can name too. A field no
 * catalogue carries stays raw, exactly as that field's own line would; with
 * no translator the list reads as it was written.
 */
const FIELDS_KEY = "fields";

/** The column a record keeps its modules' own fields in. */
const STORAGE_BLOCK_KEY = "meta_data";

/** The approval entry's own target descriptor (`{type, id, number}`). */
const APPROVAL_TARGET_KEY = "approves";

/**
 * The acts a module writes in a snapshot's `action` beside an UPDATE row.
 *
 * A rental booking is one record under several acts — handed out, taken back,
 * extended, cancelled — and the journal's Action column is where the act
 * belongs. Written out in the Detail column as well, the reader met the code
 * (`action: EXTEND`) instead of the word.
 */
const WORKFLOW_ACTIONS: ReadonlySet<string> = new Set([
  "PICKUP",
  "RETURN",
  "EXTEND",
  "CANCEL",
]);

/**
 * The acts a sales order or price list writes in a snapshot's `act` beside an
 * UPDATE row.
 *
 * The Action column words them, the way a rental booking's `action` reads
 * there. Written out in the Detail column too, the reader met the code
 * (`act: close`) instead of the word the screen uses.
 */
const SALES_ACTS: ReadonlySet<string> = new Set([
  "create",
  "edit",
  "confirm",
  "reserve",
  "return",
  "add_line",
  "edit_line",
  "remove_line",
  "payment",
  "send",
  "cancel",
  "close",
  "refuse",
  "promise",
  "invoice_outcome",
  "invoice_reopen",
  "add_row",
  "remove_row",
]);

/**
 * The acts an order link writes in a snapshot's `act` beside its CREATE or
 * UPDATE row. The Action column words them, and the Detail column hides the
 * code the same way it hides a sales order's act.
 */
const ORDER_LINK_ACTS: ReadonlySet<string> = new Set([
  "issued",
  "replaced",
  "switched_off",
  "sent",
  "order_received",
  "order_withdrawn",
]);

/**
 * How a snapshot names its own record, or null when it does not.
 *
 * The identity is already in the record: reading it costs no query, which is
 * what a journal cannot afford per row.
 */
function identityKey(
  snapshot: Record<string, unknown>,
  targetType?: string,
): string | null {
  const keys =
    targetType === "document" ? DOCUMENT_IDENTITY_KEYS : IDENTITY_KEYS;
  for (const key of keys) {
    const value = snapshot[key];
    if (typeof value === "string" && value.trim() !== "") return key;
  }
  return null;
}

export function snapshotIdentity(
  snapshot: unknown,
  targetType?: string,
): string | null {
  if (!isPlainObject(snapshot)) return null;
  const key = identityKey(snapshot, targetType);
  const value = key === null ? null : snapshot[key];
  return typeof value === "string" ? value : null;
}

/** A name for an id, when the page already knows one.
 *
 * *kind* is the reference the field names — `organization` for
 * `organization_id`, `storage_location` for `storage_location_id`, and
 * nothing at all for a value that is not a reference. A caller that can say
 * which kind it is asking about gets the name that belongs to that kind, and
 * a caller that cannot says so, rather than taking whatever the page holds.
 */
export type IdResolver = (uuid: string, kind?: string) => string | null;

/**
 * The journal's name for the kind a snapshot field names.
 *
 * The two vocabularies were written apart: a field says
 * `storage_location_id` while the row about that shelf is typed `storage`,
 * and a field says `template_id` against `product_template`. Everything else
 * is spelled the same on both sides, which is why this table holds the
 * exceptions and not the rule.
 */
const REFERENCE_TARGET_TYPES: Record<string, string> = {
  storage_location: "storage",
  template: "product_template",
  profile: "product_profile",
  user: "org_member",
};

export function referenceTargetType(kind: string): string {
  return REFERENCE_TARGET_TYPES[kind] ?? kind;
}

/**
 * The reference kind a field names, when it names one.
 *
 * `organization_id` names an organization; `reason` names nothing that can be
 * looked up. The kind travels with the id to the resolver so that a name can
 * only ever come from a row of the kind the field asked about.
 */
function referenceKindOf(path: string): string | undefined {
  const field = path.split(".").pop() ?? "";
  return field.endsWith(REFERENCE_ID_SUFFIX) &&
    field.length > REFERENCE_ID_SUFFIX.length
    ? field.slice(0, -REFERENCE_ID_SUFFIX.length)
    : undefined;
}

const REFERENCE_ID_SUFFIX = "_id";
const REFERENCE_NAME_SUFFIX = "_name";
const REFERENCE_CODE_SUFFIX = "_code";

/**
 * The references the app names by code, keyed by the reference's base.
 *
 * A seeded category is stored under its seed's English (`Dairy`) and read by
 * every screen through the code it carries. A journal that prints the record's
 * own name answers with a word the product screen never uses — one category,
 * one name — so when the snapshot carries the code, the label comes from the
 * same resolver the rest of the app reads it through.
 */
const REFERENCE_CODE_RESOLVERS: Record<
  string,
  (t: TranslateFn, code: string, name: string) => string
> = {
  category: categoryLabel,
};

/** True for the readings a value takes when there is nothing there. */
function isEmptyValue(text: string): boolean {
  return text === "" || text === "—";
}

/**
 * The name the snapshot hung beside a reference id, when it hung one there.
 *
 * A journal row that says `Location: 67d57628` answers nothing the reader
 * asked: the snapshot carries the name the record had when the change was
 * written, because the row it points at can be renamed afterwards. That name
 * is the id's label, not a change of its own. Where the snapshot also carries
 * the reference's code and the app reads that reference by code, the code's
 * label wins — and a code no catalogue knows falls back to the name written
 * down, then to the shortened id.
 */
function referenceNameOf(
  container: Record<string, unknown>,
  key: string,
  t?: TranslateFn,
): string | null {
  if (!key.endsWith(REFERENCE_ID_SUFFIX)) return null;
  const base = key.slice(0, -REFERENCE_ID_SUFFIX.length);
  const name = container[`${base}${REFERENCE_NAME_SUFFIX}`];
  const recorded = typeof name === "string" && name.trim() !== "" ? name : null;
  const resolver = REFERENCE_CODE_RESOLVERS[base];
  const code = container[`${base}${REFERENCE_CODE_SUFFIX}`];
  if (t && resolver && typeof code === "string" && code.trim() !== "") {
    const label = resolver(t, code, "");
    if (label) return label;
  }
  // A unit is recorded by its symbol (`pcs`), which the app's own screens
  // print as the interface language writes it (`szt.`); the journal does too.
  // A symbol nobody translated (a unit the organization made) stays as it is.
  if (t && recorded && (base === "uom" || base.endsWith("_uom"))) {
    return unitLabel(t, recorded);
  }
  return recorded;
}

/**
 * A price as money, when the entry carries its currency beside it. An entry
 * written without one keeps the bare number: a currency guessed now may not
 * be the one the price was typed in.
 */
function priceOf(
  container: Record<string, unknown>,
  key: string,
): string | null {
  if (key !== "purchase_price") return null;
  const { purchase_price: amount, currency } = container;
  if (typeof currency !== "string" || currency === "") return null;
  if (typeof amount !== "string" && typeof amount !== "number") return null;
  return formatUnitPrice(amount, currency);
}

const MONEY_FIELDS: ReadonlySet<string> = new Set([
  "total_cost",
  "material_cost",
]);

/** A whole amount as money when the entry carries its currency beside it. */
function moneyOf(
  container: Record<string, unknown>,
  key: string,
): string | null {
  if (!MONEY_FIELDS.has(key)) return null;
  const amount = container[key];
  const currency = container.currency;
  if (typeof currency !== "string" || currency === "") return null;
  if (typeof amount !== "string" && typeof amount !== "number") return null;
  return formatMoney(amount, currency);
}

/** What a figure is in, written beside it: read with it, never on its own. */
const MEASURE_KEYS: ReadonlySet<string> = new Set([
  "quantity_unit",
  "piece_measure",
  "piece_measure_unit",
  "price_unit",
  "price_currency",
]);

const QUANTITY_FIELDS: ReadonlySet<string> = new Set([
  "quantity",
  "planned_qty",
  "qty_per_batch",
  "kept_quantity",
  "whole_quantity",
]);

/**
 * A purchase price per the unit the product page quotes it in, from one side
 * of an entry. The stored figure is per the record's own unit, which an edit
 * names `price_unit` and a new record `quantity_unit`. Null where the side
 * names no money or no unit.
 */
function quotedPriceText(
  record: unknown,
  t: TranslateFn,
  units?: UomCategory[],
): string | null {
  if (!isPlainObject(record)) return null;
  const { purchase_price: amount, currency } = record;
  const symbol = record.price_unit ?? record.quantity_unit;
  if (typeof amount !== "string" && typeof amount !== "number") return null;
  if (typeof currency !== "string" || currency === "") return null;
  if (typeof symbol !== "string" || symbol === "") return null;
  const quoted = quotedPrice(units, amount, findUomBySymbol(units, symbol));
  const price = formatUnitPrice(quoted.amount, currency);
  return `${price} / ${unitLabel(t, quoted.unit?.symbol ?? symbol)}`;
}

/**
 * A quantity with its unit and a price as money per unit, where the entry
 * says what they are in. One written without keeps the bare number.
 */
function measured(
  changes: AuditChange[],
  snapshot: Record<string, unknown>,
  t?: TranslateFn,
  units?: UomCategory[],
): AuditChange[] {
  if (!t) return changes;
  const text = (key: string) => {
    const value = snapshot[key];
    return typeof value === "string" ? value : "";
  };
  const unit = text("quantity_unit");
  const priceUnit = text("price_unit");
  const currency = text("price_currency");
  // What one piece of the product weighs, when the entry says: a part of a
  // piece then reads in that measure, as the product list reads it.
  const pieceSize = Number(text("piece_measure"));
  const pieceUnit = text("piece_measure_unit");
  const recordedSide = (side: "before" | "after") => {
    const record = snapshot[side];
    return isPlainObject(record) ? record.quantity : undefined;
  };
  // The unit a price is per is read with the price: a changed one is not a
  // line of its own, the change of unit already is.
  const lines = changes.filter((change) => change.path !== "price_unit");
  return lines.map((change) => {
    if (change.path === "purchase_price") {
      const after = isPlainObject(snapshot.after) ? snapshot.after : snapshot;
      return {
        ...change,
        from: quotedPriceText(snapshot.before, t, units) ?? change.from,
        to: quotedPriceText(after, t, units) ?? change.to,
      };
    }
    if (unit && QUANTITY_FIELDS.has(change.path)) {
      const withUnit = (side: string, recorded?: unknown) => {
        if (isEmptyValue(side)) return side;
        const part =
          change.path === "quantity" && pieceSize > 0 && pieceUnit
            ? partialPackage({
                quantity: typeof recorded === "string" ? recorded : undefined,
                uom: { category_name: "Unit" },
                pieceMeasure: { value: pieceSize, symbol: pieceUnit },
              })
            : null;
        return part
          ? formatQuantityLocalized(t, part.amount, part.symbol)
          : `${side} ${unitLabel(t, unit)}`;
      };
      return {
        ...change,
        from:
          change.from === null
            ? null
            : withUnit(change.from, recordedSide("before")),
        to: withUnit(change.to, recordedSide("after")),
      };
    }
    if (change.path === "approval_threshold" && text("currency")) {
      const formatSide = (side: string) =>
        isEmptyValue(side) ? side : formatMoney(side, text("currency"));
      // The line holds the number as the reader writes it; money is formatted
      // from the number as recorded.
      const recorded = (side: "before" | "after", shown: string) => {
        const record = snapshot[side];
        const value = isPlainObject(record) ? record.approval_threshold : null;
        return typeof value === "string" || typeof value === "number"
          ? formatSide(String(value))
          : shown;
      };
      return {
        ...change,
        from: change.from === null ? null : recorded("before", change.from),
        to: recorded("after", change.to),
      };
    }
    if (change.path === "typed_unit_price" && currency) {
      const formatSide = (side: string) => {
        if (isEmptyValue(side)) return side;
        const price = formatUnitPrice(side, currency);
        return priceUnit ? `${price} / ${unitLabel(t, priceUnit)}` : price;
      };
      return {
        ...change,
        from: change.from === null ? null : formatSide(change.from),
        to: formatSide(change.to),
      };
    }
    return change;
  });
}

/** True when `key` is a label written for a reference id beside it. */
function isReferenceLabel(
  key: string,
  container: Record<string, unknown>,
): boolean {
  for (const suffix of [REFERENCE_NAME_SUFFIX, REFERENCE_CODE_SUFFIX]) {
    if (!key.endsWith(suffix)) continue;
    const base = key.slice(0, -suffix.length);
    if (`${base}${REFERENCE_ID_SUFFIX}` in container) return true;
  }
  return false;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

/**
 * One side of a change as a record to walk into, or null when it is not one.
 *
 * Nothing at all is an empty record: the two sides of a field that just
 * appeared have to be the same shape for the walk to name the fields instead
 * of printing the whole value. Anything that is neither an object nor absent
 * stays null — an array beside a record is a value, not a pair to descend.
 */
function absentAsEmpty(value: unknown): Record<string, unknown> | null {
  if (isPlainObject(value)) return value;
  return value === null || value === undefined ? {} : null;
}

/**
 * A value as the journal shows it.
 *
 * Floats are rounded. A nutrition figure stored as a 32-bit float reads back
 * as `1.7999999523162842`, and eighteen digits of a rounding artefact is not
 * something anybody meant to record. The value in the data — and in the CSV
 * export, which writes the snapshot itself — is untouched.
 *
 * A timestamp is formatted, not printed. The backend writes dates as ISO
 * (`deadline: 2026-09-25T23:59:59.999999+00:00`), and that string is never
 * shown as written — microseconds, offset and all — in a
 * column whose every other row says `18.09.2026, 14:41`. The same formatter
 * the column beside it uses, so one date has one spelling on one screen.
 *
 * A value in capitals is a code the backend chose, and it goes through the
 * catalogue before it is printed: `Scope type: ALL` reads `Typ zakresu:
 * Wszystkie`, and `Nowy status: CONFIRMED` reads `Potwierdzone` — the word
 * the record's own list shows, in the same catalogue the other codes read.
 * One code carries one word: a completed order and a closed attestation
 * spell their close differently in some languages, and the row names the
 * record, so the reader is not left guessing which one it is. Only when the
 * catalogue has no word — an unlisted code stays as it arrived, which is
 * where it was before this line existed.
 *
 * UUIDs are evidence, not reading: they shorten unless the page can name
 * what they point at — and *kind* says which kind of thing this one is, so
 * the page can only answer with a name of that kind.
 *
 * A record inside the entry reads as its fields, each under the name the
 * journal gives it; braces and quotes are the store's notation.
 */
export function formatAuditValue(
  value: unknown,
  resolveId?: IdResolver,
  t?: TranslateFn,
  kind?: string,
): string {
  if (Array.isArray(value)) {
    // A record is itself a comma-separated list, so records part by more.
    const separator = value.some(isPlainObject) ? "; " : ", ";
    return (
      value
        .map((item) => formatAuditValue(item, resolveId, t, kind))
        .join(separator) || "—"
    );
  }
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") {
    // A boolean is an answer, not a code: "Analytics enabled: true → false"
    // is English grammar wearing a Polish label. The catalogue carries the
    // pair the way it carries enum codes, and a catalogue that is not loaded
    // yet leaves the raw literal — the reader loses nothing they had.
    const word = t?.(`common:settings.audit.values.${value ? "YES" : "NO"}`, {
      defaultValue: "",
    });
    if (word) return word;
    return String(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return String(value);
    // `toPrecision` rather than a fixed number of decimals: it keeps a small
    // value (0.0001234) that rounding to three places would flatten to zero.
    return Number.isInteger(value)
      ? String(value)
      : String(Number(value.toPrecision(6)));
  }
  if (isPlainObject(value)) return recordText(value, resolveId, t);
  const text = String(value);
  if (UUID_PATTERN.test(text)) {
    return resolveId?.(text, kind) ?? text.slice(0, 8);
  }
  if (ISO_DATE_TIME_PATTERN.test(text) && !Number.isNaN(Date.parse(text))) {
    // A day is not a moment: `expiry_date` carries `2026-01-01`, and
    // formatting it as a timestamp printed a midnight nobody recorded.
    return text.includes("T") ? formatDateTime(text) : formatDate(text);
  }
  if (DECIMAL_STRING_PATTERN.test(text)) {
    // The reader's number, the same one the quantity fields show: the
    // store's scale ("2.000") is not a shape anybody typed.
    return formatQuantityLocale(text);
  }
  if (ENUM_CODE_PATTERN.test(text)) {
    // The catalogue lives in `common`, and this function is reached from
    // screens whose `t` is bound to another namespace (the item card reads
    // its history with the `items` translator): without the explicit
    // namespace a boolean or a code never found its word there.
    const word = t?.(`common:settings.audit.values.${text}`, {
      defaultValue: "",
    });
    if (word) return word;
  }
  return text;
}

/** A record as "Label: value" pairs, a reference by the name beside it. */
function recordText(
  record: Record<string, unknown>,
  resolveId?: IdResolver,
  t?: TranslateFn,
): string {
  const fields = Object.entries(record).flatMap(([key, value]) => {
    if (isReferenceLabel(key, record)) return [];
    const text =
      referenceNameOf(record, key, t) ?? leafText(key, value, resolveId, t);
    return isEmptyValue(text)
      ? []
      : [`${t ? auditFieldLabel(key, t) : key}: ${text}`];
  });
  return fields.join(", ") || "—";
}

/**
 * The writer's word for a secret that moved, whose value the journal does
 * not carry. Two identical masks on either side of an arrow read as nothing
 * happening, and the line was dropped — so a rotated API key showed up as a
 * dash in the Details column. The backend sends this instead of a second
 * mask; the reader gets it in their own language.
 */
const ROTATED_VALUE = "ROTATED_VALUE";

/** The stored print layouts and their keys on the document settings screen. */
const PRINT_LAYOUT_NAMES: Record<string, string> = {
  auto: "layoutAuto",
  standard: "layoutStandard",
  pl_pz: "layoutPlPz",
};

const MAINTENANCE_TYPE_KEYS: Record<string, string> = {
  REPAIR: "equipment:maintenance.type_repair",
  CLEANING: "equipment:maintenance.type_cleaning",
  UPGRADE: "equipment:maintenance.type_upgrade",
  INSPECTION: "equipment:maintenance.type_inspection",
  OTHER: "equipment:maintenance.type_other",
};

const INSPECTION_RESULT_KEYS: Record<string, string> = {
  PASSED: "equipment:inspections.passed",
  FAILED: "equipment:inspections.failed",
};

const DISCREPANCY_CODE_KEYS: Record<string, string> = {
  DAMAGE: "stock_takes:reasons.discrepancy.codes.DAMAGE",
  EXPIRED: "stock_takes:reasons.discrepancy.codes.EXPIRED",
  LOSS: "stock_takes:reasons.discrepancy.codes.LOSS",
  WRONG_LOCATION: "stock_takes:reasons.discrepancy.codes.WRONG_LOCATION",
  WRONG_UNIT: "stock_takes:reasons.discrepancy.codes.WRONG_UNIT",
  MISCOUNT: "stock_takes:reasons.discrepancy.codes.MISCOUNT",
  SYSTEM_ERROR: "stock_takes:reasons.discrepancy.codes.SYSTEM_ERROR",
  OTHER: "stock_takes:reasons.discrepancy.codes.OTHER",
};

const DISPUTE_TYPE_KEYS: Record<string, string> = {
  MISSING: "equipment:attestation.disputeType.MISSING",
  DAMAGED: "equipment:attestation.disputeType.DAMAGED",
  WRONG_ITEM: "equipment:attestation.disputeType.WRONG_ITEM",
  OTHER: "equipment:attestation.disputeType.OTHER",
};

/** Who took a unit out of booking: the words of the rentals' own screen. */
const BLOCK_SOURCE_KEYS: Record<string, string> = {
  MANUAL: "rentals:blocks.source.manual",
  SERVICE: "rentals:blocks.source.service",
};

/** The kinds of record an approval workflow stands in front of. */
const WORKFLOW_TARGET_KEYS: Record<string, string> = {
  document: "approvals:workflows.targetType_document",
  equipment_checkout: "approvals:workflows.targetType_equipment_checkout",
  purchase_order: "approvals:workflows.targetType_purchase_order",
};

/** The word for a code listed in *keys*; empty for a code nobody listed. */
function mappedWord(
  t: TranslateFn,
  keys: Record<string, string>,
  code: string,
): string {
  const key = keys[code];
  return key ? t(key, { defaultValue: "" }) : "";
}

/**
 * The value dictionaries the reader shares with the screens that own them.
 *
 * One event, one vocabulary: the asset screen's history read
 * `Dostępny → Wycofany` while the journal read `AVAILABLE → RETIRED` for
 * the same change — two screens, two dictionaries, one status. The keys
 * here are the owning screen's own (`equipment:status.*`, the roles screen's
 * `settings.organization.memberRoles.*`), so a word changed there changes
 * here, and a code no dictionary carries stays as the record wrote it.
 */
const VALUE_RESOLVERS: Record<
  string,
  (t: TranslateFn, code: string) => string
> = {
  profile_id: (t, code) => auditProfileName(t, code, ""),
  focus_module: (t, code) => auditModuleName(t, code, ""),
  // The module a copied layout belongs to: the name its card carries.
  module: (t, code) => auditModuleName(t, code, ""),
  // A category is tagged with the module it belongs to; a tag that names no
  // module stays as written.
  context_tag: (t, code) => auditModuleName(t, code, ""),
  equipment_status: (t, code) =>
    t(`equipment:status.${code.toLowerCase()}`, { defaultValue: "" }),
  // The condition an asset came back in: the words the return dialog offers.
  condition: (t, code) =>
    t(`equipment:assignments.condition_${code.toLowerCase()}`, {
      defaultValue: "",
    }),
  // What a location is for: the system's own word, not a column value.
  // i18n-keys: internal | customer | inventory | production
  usage: (t, code) => t(`locations:usage.${code}`, { defaultValue: "" }),
  role: (t, code) =>
    t(`common:settings.organization.memberRoles.${code}`, {
      defaultValue: "",
    }),
  // The layout a document prints in: the names the settings screen offers.
  print_template: (t, code) =>
    PRINT_LAYOUT_NAMES[code]
      ? t(`warehouse:profile.${PRINT_LAYOUT_NAMES[code]}`, { defaultValue: "" })
      : "",
  // A restore writes the reason the product was deleted for as a field of its
  // own; the archive and the delete entry word the same code from `reasons`.
  deletion_reason: (t, code) =>
    t(`common:settings.audit.reasons.${code}`, { defaultValue: "" }),
  // What was decided on a purchase order: the journal writes the word of the
  // act (`requested`, `approved`, `rejected`), not a capitalised code.
  approval: (t, code) =>
    t(`common:settings.audit.values.approval_${code}`, { defaultValue: "" }),
  // A partner's kind, in the partners screen's own words. A document's type
  // shares the field name; the partners file has no word for it, and it
  // falls through to the journal's own values.
  type: (t, code) => t(`partners:types.${code}`, { defaultValue: "" }),
  // Why a counted quantity differs: the words the counting screen offers. A
  // code it has no word for (an order line's shortage) falls through to the
  // journal's own values.
  discrepancy_code: (t, code) => mappedWord(t, DISCREPANCY_CODE_KEYS, code),
  // What kind of maintenance was done: the words the maintenance form offers.
  maintenance_type: (t, code) => mappedWord(t, MAINTENANCE_TYPE_KEYS, code),
  // How an inspection ended: the words the recording form offers.
  inspection_result: (t, code) => mappedWord(t, INSPECTION_RESULT_KEYS, code),
  // What a person reported on an attestation: the attestation screen's words.
  dispute_type: (t, code) => mappedWord(t, DISPUTE_TYPE_KEYS, code),
  // A service block's author. Other writers use the key for a source of
  // data, which stays as written.
  source: (t, code) => mappedWord(t, BLOCK_SOURCE_KEYS, code),
  // What a module row is about: the configuration it changed, in words.
  subject: (t, code) => subjectWord(t, code),
};

/** The subjects a writer codes as one word, and the key each is read by. */
const PLAIN_SUBJECTS: Record<string, string> = {
  "reorder-rule": "reorderRule",
  pricelist: "pricelist",
  settings: "settings",
  profile: "documentProfile",
  "putaway-rule": "putawayRule",
  "putaway-capacity": "putawayCapacity",
  "putaway-location": "putawayLocation",
};

/** The subjects that name which one, as `<kind>:<name>`. */
const NAMED_SUBJECTS: Record<string, string> = {
  "profile-preset": "profilePreset",
  "type-config": "documentType",
  "tax-rate": "taxRate",
};

/**
 * The configuration a module's journal row is about, as the writer coded it:
 * `reorder-rule`, `pricelist`, `workflow:<target type>`. A subject the reader
 * has no word for stays as it was written.
 */
function subjectWord(t: TranslateFn, code: string): string {
  const plain = PLAIN_SUBJECTS[code];
  if (plain) {
    // i18n-keys: reorderRule | pricelist | settings | documentProfile | putawayRule | putawayCapacity | putawayLocation
    return t(`common:settings.audit.subjects.${plain}`, { defaultValue: "" });
  }
  const [kind, ...rest] = code.split(":");
  const named = NAMED_SUBJECTS[kind];
  if (named && rest.length) {
    // i18n-keys: profilePreset | documentType | taxRate
    return t(`common:settings.audit.subjects.${named}`, {
      name: rest.join(":"),
      defaultValue: "",
    });
  }
  if (code.startsWith("workflow:")) {
    const target = code.slice("workflow:".length);
    return t("common:settings.audit.subjects.workflow", {
      target: mappedWord(t, WORKFLOW_TARGET_KEYS, target) || target,
      defaultValue: "",
    });
  }
  return "";
}

/**
 * An order line as the journal writes it: the parts, not a sentence.
 *
 * The name and quantity always come, the rest only when the line has it — see
 * `_line_state` in the purchase-orders journal. The words between the parts
 * are the reader's, which is why the entry holds data: a sentence written
 * once in English stays English for every reader after. A line written before
 * that as a plain string is printed as it was.
 */
function purchaseOrderLineText(
  line: Record<string, unknown>,
  resolveId: IdResolver | undefined,
  t: TranslateFn,
): string {
  const show = (value: unknown) => formatAuditValue(value, resolveId, t);
  const text = (value: unknown) => String(value ?? "").trim();
  let head = `${text(line.name)} × ${show(line.quantity)}`;
  if (text(line.unit)) head += ` ${unitLabel(t, text(line.unit))}`;
  if (line.unit_price != null) head += ` @ ${show(line.unit_price)}`;
  const parts = [head];
  if (line.tax_rate != null) {
    parts.push(
      t("common:settings.audit.poLine.tax", {
        rate: show(line.tax_rate),
        defaultValue: "",
      }),
    );
  }
  if (text(line.product)) {
    parts.push(
      t("common:settings.audit.poLine.product", {
        name: text(line.product),
        defaultValue: "",
      }),
    );
  }
  if (typeof line.reorder_rule === "string") {
    parts.push(
      line.reorder_rule
        ? t("common:settings.audit.poLine.reorderRule", {
            location: line.reorder_rule,
            defaultValue: "",
          })
        : t("common:settings.audit.poLine.reorderRuleUnnamed", {
            defaultValue: "",
          }),
    );
  }
  if (text(line.notes)) {
    parts.push(
      t("common:settings.audit.poLine.note", {
        text: text(line.notes),
        defaultValue: "",
      }),
    );
  }
  return parts.join(" · ");
}

/**
 * The fields that hold module names, one or many. A profile switch writes the
 * set it enabled and the set it disabled; onboarding writes the whole set the
 * organization starts with. Raw, that is `announcements, categories, core` —
 * the keys of the code, in a journal read by the people who run the business.
 */
const MODULE_LIST_FIELDS: ReadonlySet<string> = new Set([
  "enabled_modules",
  "enabled",
  "disabled",
]);

/**
 * A module's name as the module catalogue prints it (`modules.<key>.name`,
 * docs/MODULE_NAMES.md), or *fallback* when the catalogue has none (a
 * community module the build does not know). The base is the one entry that
 * carries `title` instead of `name`. The journal keeps no vocabulary of its
 * own: onboarding writes every built-in key into the set an organization
 * starts with, and each of them is a catalogue entry.
 */
export function auditModuleName(
  t: TranslateFn,
  name: string,
  fallback: string = name,
): string {
  return (
    t(`modules:modules.${name}.${name === "core" ? "title" : "name"}`, {
      defaultValue: "",
    }) || fallback
  );
}

/** A workspace mode's name as the Settings screen prints it. */
export function auditProfileName(
  t: TranslateFn,
  id: string,
  fallback: string = id,
): string {
  return t(`common:profiles.${id}.name`, { defaultValue: "" }) || fallback;
}

/**
 * How a leaf value reads on a journal line — formatAuditValue, except for
 * the writer's sentinels and the dictionaries the owning screens carry. The
 * equipment status machine's UNKNOWN reads as the absence it names: the
 * writers stopped recording it, and rows that already carry it still have to
 * read as what they mean, an asset that simply had no status before, not a
 * state nobody declared. A replaced secret reads as the fact that it was
 * replaced. A value that is not there reads as the dash every other column
 * prints: `Description: abc →` was an arrow at nothing.
 */
function leafText(
  path: string,
  value: unknown,
  resolveId?: IdResolver,
  t?: TranslateFn,
): string {
  const leaf = path.split(".").pop() ?? "";
  if (t && Array.isArray(value) && MODULE_LIST_FIELDS.has(leaf)) {
    return (
      value.map((module) => auditModuleName(t, String(module))).join(", ") ||
      "—"
    );
  }
  if (t && Array.isArray(value) && leaf === "permissions") {
    // A key's permissions read by the labels its dialog shows: the page
    // names the ones the permission catalogue knows (`resolveId` with the
    // kind "permission"), this module's own wording comes next. A permission
    // no screen has a sentence for stays as the key was issued with it.
    return (
      value
        .map(
          (permission) =>
            resolveId?.(String(permission), "permission") ||
            t(
              `api_keys:capabilities.permissions.${String(permission).replace(/:/g, "_")}`,
              { defaultValue: "" },
            ) ||
            String(permission),
        )
        .join(", ") || "—"
    );
  }
  const returnedUnits = returnedUnitsText(leaf, value, resolveId, t);
  if (returnedUnits) return returnedUnits;
  const orderLines = purchaseOrderLinesText(leaf, value, resolveId, t);
  if (orderLines) return orderLines;
  const kitMembers = kitMembersText(leaf, value, resolveId, t);
  if (kitMembers) return kitMembers;
  const text = formatAuditValue(value, resolveId, t, referenceKindOf(path));
  if (text === "UNKNOWN" && leaf === "equipment_status") {
    return "—";
  }
  if (text === ROTATED_VALUE) {
    return t ? t("common:settings.audit.secretChanged") : "—";
  }
  if (text === "") {
    return "—";
  }
  if (t && typeof value === "string" && path.startsWith("meta_data.")) {
    // A select field of the product form stores the option as written
    // ("Yes"), and a field the platform seeds carries a catalogue entry for
    // each option so the form can say it in the reader's language. The
    // history reads the same entry; an option nobody catalogued (a field the
    // organization made) is the owner's own word and stays as written.
    const word = t(`items:fieldOptions.${leaf}.${value}`, { defaultValue: "" });
    if (word) return word;
  }
  if (t) {
    const word = fieldValueWord(leaf, value, text, t);
    if (word) return word;
  }
  return text;
}

/**
 * A stored value in the word of the field it sits under: the owning screen's
 * dictionary (`VALUE_RESOLVERS`), or, for a field with none, the catalogue's
 * `<field>_<value>`. A lowercase code (`usage: internal`) is not one of the
 * capitalised codes `formatAuditValue` words, so it is named by its field:
 * `settings.audit.values.usage_internal`.
 */
function fieldValueWord(
  leaf: string,
  value: unknown,
  text: string,
  t: TranslateFn,
): string {
  const resolver = VALUE_RESOLVERS[leaf];
  const code = typeof value === "string" ? value : text;
  if (resolver) return resolver(t, code) ?? "";
  if (typeof value !== "string") return "";
  return (
    t(`common:settings.audit.values.${leaf}_${value}`, { defaultValue: "" }) ||
    stockTakeStatusWord(leaf, value, t)
  );
}

/** The fields a stock take's entries write its status under. */
const STATUS_FIELDS = new Set(["status", "old_status", "new_status"]);

const STOCK_TAKE_STATUS_KEYS = new Map([
  ["draft", "stock_takes:statuses.draft"],
  ["in_progress", "stock_takes:statuses.in_progress"],
  ["completed", "stock_takes:statuses.completed"],
  ["cancelled", "stock_takes:statuses.cancelled"],
]);

/**
 * A stock take's status in the words of its own screen. The journal stores it
 * in lowercase (`in_progress`), which the capitalised codes of the catalogue
 * never match.
 */
function stockTakeStatusWord(
  leaf: string,
  value: string,
  t: TranslateFn,
): string {
  const key = STOCK_TAKE_STATUS_KEYS.get(value);
  if (!key || !STATUS_FIELDS.has(leaf)) return "";
  return t(key, { defaultValue: "" });
}

/**
 * The units a return brought back, each with the condition it came in.
 *
 * The writer keeps them as `{name, condition, note}` so the journal can say
 * "Łoś -10°C — Uszkodzony" instead of a map of unit ids to codes. A condition
 * reads through the dictionary the equipment screens use, the same way a
 * check-in's condition does everywhere else.
 */
function returnedUnitsText(
  leaf: string,
  value: unknown,
  resolveId: IdResolver | undefined,
  t: TranslateFn | undefined,
): string | null {
  if (!t || leaf !== "units" || !Array.isArray(value) || value.length === 0) {
    return null;
  }
  if (!value.every(isPlainObject)) return null;
  return value
    .map((unit) => {
      const name = String(unit.name ?? unit.item_name ?? "—").trim() || "—";
      const condition =
        typeof unit.condition === "string"
          ? leafText("condition", unit.condition, resolveId, t)
          : "";
      const note =
        typeof unit.note === "string" && unit.note.trim() !== ""
          ? ` (${unit.note.trim()})`
          : "";
      return condition ? `${name} — ${condition}${note}` : `${name}${note}`;
    })
    .join("; ");
}

/** The `lines` of an order entry, or what did not arrive when it closed,
 * worded for the reader — or null when the value is not that shape (a recipe
 * counts its lines; an old entry holds text). */
function purchaseOrderLinesText(
  leaf: string,
  value: unknown,
  resolveId: IdResolver | undefined,
  t: TranslateFn | undefined,
): string | null {
  if (
    !t ||
    (leaf !== "lines" && leaf !== "not_delivered") ||
    !Array.isArray(value) ||
    value.length === 0
  ) {
    return null;
  }
  if (!value.every(isPlainObject)) return null;
  return value
    .map((line) => purchaseOrderLineText(line, resolveId, t))
    .join("; ");
}

/**
 * What a rental kit holds, worded like the lines of a booking. A member is a
 * model or one unit; an entry without the unit's name asks the page for it.
 */
function kitMembersText(
  leaf: string,
  value: unknown,
  resolveId: IdResolver | undefined,
  t: TranslateFn | undefined,
): string | null {
  if (!t || leaf !== "members" || !Array.isArray(value) || !value.length) {
    return null;
  }
  if (!value.every(isPlainObject)) return null;
  return value
    .map((member) => {
      const name =
        member.name ??
        member.model ??
        formatAuditValue(member.item_id, resolveId, t, "item");
      return purchaseOrderLineText({ ...member, name }, resolveId, t);
    })
    .join("; ");
}

/** The key under which a category records the fields its products carry. */
const FIELD_DEFINITIONS_KEY = "field_definitions";

type Definition = Record<string, unknown>;

/** A definition as a person names it: "Thread size (Dropdown, required)". */
function fieldDefinitionText(d: Definition, t: TranslateFn): string {
  // A system field is stored under the catalogue's English word; the field
  // builder names it from `items:fields.<key>`, and so does the journal.
  const stored = String(d.label || d.key || "—");
  const label =
    (d.is_system === true &&
      typeof d.key === "string" &&
      seededFieldWord(d.key, t)) ||
    stored;
  const details = [
    d.type && t(`modules:fieldBuilder.types.${d.type}`, { defaultValue: "" }),
    d.required === true && t("common:settings.audit.fieldDefinitions.required"),
  ].filter(Boolean);
  return details.length ? `${label} (${details.join(", ")})` : label;
}

/**
 * A category's field definitions as the fields added, removed or changed,
 * matched by key, each definition on its own line rather than as JSON. Null when
 * a side is not a list of definitions, so the generic walk still applies.
 */
function fieldDefinitionChange(
  before: unknown,
  after: unknown,
  t?: TranslateFn,
): AuditChange | null {
  const list = (v: unknown) =>
    v == null ? [] : Array.isArray(v) && v.every(isPlainObject) ? v : null;
  const was = list(before);
  const is = list(after);
  if (!t || !was || !is) return null;
  const keyOf = (d: Definition) => String(d.key ?? d.label);
  const wasBy = new Map<string, Definition>(was.map((d) => [keyOf(d), d]));
  const isBy = new Map<string, Definition>(is.map((d) => [keyOf(d), d]));
  const say = (verb: "added" | "removed" | "changed", d: Definition) => {
    const field = fieldDefinitionText(d, t);
    if (verb === "added") {
      return t("common:settings.audit.fieldDefinitions.added", { field });
    }
    return verb === "removed"
      ? t("common:settings.audit.fieldDefinitions.removed", { field })
      : t("common:settings.audit.fieldDefinitions.changed", { field });
  };
  const lines = [
    ...is.flatMap((d) => {
      const old = wasBy.get(keyOf(d));
      if (!old) return [say("added", d)];
      return JSON.stringify(old) === JSON.stringify(d)
        ? []
        : [say("changed", d)];
    }),
    ...was.filter((d) => !isBy.has(keyOf(d))).map((d) => say("removed", d)),
  ];
  // The same fields with the same content in another order: say so, rather
  // than falling through to the lists printed as JSON.
  if (!lines.length && was.map(keyOf).join("\n") !== is.map(keyOf).join("\n")) {
    lines.push(t("common:settings.audit.fieldDefinitions.reordered"));
  }
  return lines.length
    ? { path: FIELD_DEFINITIONS_KEY, from: null, to: lines.join("; ") }
    : null;
}

/**
 * The fields a category carried, named without a verb — what a flat snapshot
 * (a deletion keeps the list as it stood) can honestly say: nothing was added
 * by it. Null when the value is not a list of definitions.
 */
function fieldDefinitionNames(value: unknown, t?: TranslateFn): string | null {
  if (!t || !Array.isArray(value) || !value.every(isPlainObject)) return null;
  return value.map((d) => fieldDefinitionText(d, t)).join(", ") || null;
}

function walk(
  before: unknown,
  after: unknown,
  prefix: string,
  depth: number,
  out: AuditChange[],
  resolveId?: IdResolver,
  beforeName?: string | null,
  afterName?: string | null,
  t?: TranslateFn,
): void {
  // An absent side reads as an empty record so a pair can still be walked. A
  // nested setting written for the first time arrives as `null → {api_key}`,
  // and needing *both* sides to be objects meant the whole value was printed
  // as JSON — `Jina: — → {"api_key":"**********"}` — where the field names
  // were the answer. The same holds in reverse, when a value is cleared.
  if (prefix.split(".").pop() === FIELD_DEFINITIONS_KEY) {
    const change = fieldDefinitionChange(before, after, t);
    if (change) {
      out.push({ ...change, path: prefix });
      return;
    }
  }
  const beforeFields = absentAsEmpty(before);
  const afterFields = absentAsEmpty(after);
  if (depth < MAX_DEPTH && beforeFields && afterFields) {
    for (const key of new Set([
      ...Object.keys(beforeFields),
      ...Object.keys(afterFields),
    ])) {
      // The name belongs to the id on the same line, so it is read, not
      // printed under it as a change of its own.
      if (
        isReferenceLabel(key, beforeFields) ||
        isReferenceLabel(key, afterFields)
      )
        continue;
      // `before`/`after` are the envelope's own names, never a field of the
      // record. They are read at the top level (that is what makes a change
      // an arrow rather than a list); meeting one down here means a nested
      // snapshot wrapped its own two sides, and printing it would hand the
      // reader the journal's structure instead of the record's — 5246 rows
      // apiece on the day this was measured.
      if (key === "before" || key === "after") continue;
      walk(
        beforeFields[key],
        afterFields[key],
        prefix ? `${prefix}.${key}` : key,
        depth + 1,
        out,
        resolveId,
        referenceNameOf(beforeFields, key, t) ??
          priceOf(beforeFields, key) ??
          moneyOf(beforeFields, key),
        referenceNameOf(afterFields, key, t) ??
          priceOf(afterFields, key) ??
          moneyOf(afterFields, key),
        t,
      );
    }
    return;
  }
  const was = beforeName ?? leafText(prefix, before, resolveId, t);
  const is = afterName ?? leafText(prefix, after, resolveId, t);
  // A line saying `name: X → X` is not a change, and an entry made of nothing
  // else buries the one field that did move. Entries written before the
  // snapshot was narrowed to the actual difference still carry those, so the
  // reading side drops them too. Neither is a line reading `Description: — →`:
  // an empty value turning into an empty value is nothing happening, and on a
  // location move it was the line that pushed the parent off the row.
  if (was === is || (isEmptyValue(was) && isEmptyValue(is))) return;
  out.push({ path: prefix, from: was, to: is });
}

/**
 * What an entry records, one line per leaf that moved.
 *
 * A dictionary-valued field is not printed whole on both sides of the arrow:
 * a product's nutrition document from a food database would appear twice in
 * one table cell. Only the paths that differ are named, so the size of the
 * document stops deciding the size of the row.
 *
 * *t* is the reader's translator, when there is one: a reference the app
 * reads by code is printed in the word that code resolves to, the same word
 * every other screen uses.
 */
/**
 * A restore's lines. Its badge already says the deletion mark came off, and
 * the reason the record had been deleted for is a fact about that deletion,
 * not a value that moved to nothing.
 */
function restoreLines(changes: AuditChange[]): AuditChange[] {
  return changes
    .filter((change) => change.path !== "is_deleted")
    .map((change) =>
      change.path === "deletion_reason" && change.from !== null
        ? { path: change.path, from: null, to: change.from }
        : change,
    );
}

export function auditChanges(
  snapshot: unknown,
  action: string,
  resolveId?: IdResolver,
  t?: TranslateFn,
  targetType?: string,
  units?: UomCategory[],
): AuditChange[] {
  if (!isPlainObject(snapshot)) return [];
  const changes = snapshotChanges(snapshot, resolveId, t, targetType);
  const shown = action === "RESTORE" ? restoreLines(changes) : changes;
  return measured(shown, snapshot, t, units);
}

/**
 * The changes without the names in "Fields:" that another line already gives
 * from one value to the other. For a phone, where the row has one line for all
 * of it. A field no line spells out keeps its name.
 */
export function withoutRepeatedFields(
  changes: AuditChange[],
  snapshot: unknown,
  t: TranslateFn,
): AuditChange[] {
  if (!isPlainObject(snapshot)) return changes;
  const moved = changes.filter((change) => change.from !== null);
  const names = fieldNamesOf(snapshot[FIELDS_KEY]);
  if (!names || moved.length === 0) return changes;
  const rest = names.filter(
    (name) =>
      !moved.some(({ path }) => path === name || path.startsWith(`${name}.`)),
  );
  return changes.flatMap((change) => {
    if (change.path !== FIELDS_KEY || change.from !== null) return [change];
    return rest.length
      ? [{ ...change, to: fieldsListText(rest, t) ?? change.to }]
      : [];
  });
}

/** The lines of an entry, every value as it was recorded. */
function snapshotChanges(
  snapshot: Record<string, unknown>,
  resolveId?: IdResolver,
  t?: TranslateFn,
  targetType?: string,
): AuditChange[] {
  const before = snapshot.before;
  const after = snapshot.after;
  if (isPlainObject(before) && isPlainObject(after)) {
    const out: AuditChange[] = [];
    walk(before, after, "", 0, out, resolveId, undefined, undefined, t);
    // The fields beside the two sides say which part of the record moved —
    // which ingredient line of a recipe, which cost line. Without them a
    // reader gets "Qty per batch: 2 → 5" about a recipe with nine
    // ingredients. They are facts, not differences, so they read like a
    // create's fields do, and they come after what changed.
    // A field the diff already speaks is not context as well: an update that
    // moves a webhook's address carries `url` flat beside the sides, and the
    // address then read twice in one cell under one key.
    const moved = new Set(out.map((change) => change.path));
    return [
      ...out,
      ...flatFields(
        withoutSpokenBlock(snapshot, moved),
        resolveId,
        t,
        targetType,
      ).filter((change) => !moved.has(change.path)),
    ];
  }
  // A flat snapshot is not only a CREATE's shape. A stock take closed says
  // what the count produced (counted, adjusted, how many differences were
  // accepted beyond the tolerance); a document confirmed names its new
  // status; an approval stage names why it skipped itself. All of that is
  // the record of what happened, and an UPDATE row shows it rather than a dash.
  // Same reading as a CREATE: what the entry came with, minus
  // the identity (the Target column already shows it) and minus the empties.
  return flatFields(snapshot, resolveId, t, targetType);
}

/**
 * The snapshot without the storage block in its list of moved fields, once the
 * diff names what moved inside it: "Fields: Additional data" repeats those
 * lines in the words of how the record is stored.
 */
function withoutSpokenBlock(
  snapshot: Record<string, unknown>,
  moved: ReadonlySet<string>,
): Record<string, unknown> {
  const names = fieldNamesOf(snapshot[FIELDS_KEY]);
  if (!names?.includes(STORAGE_BLOCK_KEY)) return snapshot;
  const spoken = [...moved].some((path) =>
    path.startsWith(`${STORAGE_BLOCK_KEY}.`),
  );
  if (!spoken) return snapshot;
  const rest = names.filter((name) => name !== STORAGE_BLOCK_KEY);
  return { ...snapshot, [FIELDS_KEY]: rest.length ? rest : null };
}

/**
 * A scan session's status, in the reader's word.
 *
 * The session journal writes the status as the session machine spells it —
 * `active`, `cancelled` — lowercase, so it is not one of the capitalised codes
 * the catalogue lookup in `formatAuditValue` recognises. The words live in
 * the same catalogue under `wms_session_<status>`; a status nobody listed
 * stays as it was written.
 */
function sessionStatusWord(
  key: string,
  value: unknown,
  t?: TranslateFn,
): string | null {
  if (key !== "wms_session_status" || typeof value !== "string") return null;
  return (
    t?.(`common:settings.audit.values.wms_session_${value}`, {
      defaultValue: "",
    }) || null
  );
}

/** The key an AI binding's entry writes its purpose's label key under. */
const PURPOSE_LABEL_KEY = "purpose_label_key";

/**
 * An AI binding's purpose in the words its module gave it ("Read a product
 * from a photo"), from the label key the entry carries beside `vision.extract`.
 * Null when the entry has none (an older one) or the catalogue has no word.
 */
function purposeWord(
  snapshot: Record<string, unknown>,
  key: string,
  t?: TranslateFn,
): string | null {
  const labelKey = snapshot[PURPOSE_LABEL_KEY];
  if (!t || key !== "purpose" || typeof labelKey !== "string" || !labelKey) {
    return null;
  }
  return t(labelKey, { defaultValue: "" }) || null;
}

/** The field names under `FIELDS_KEY`: a list, or one comma-joined string. */
function fieldNamesOf(value: unknown): string[] | null {
  if (Array.isArray(value)) return value.map(String);
  return typeof value === "string"
    ? value.split(",").map((name) => name.trim())
    : null;
}

/**
 * The fields a writer says moved, in the reader's words.
 *
 * The item update writes the names as a list, the sales order and terms
 * writers as one comma-joined string; both are field names, so both read
 * through the same catalogue. A name no catalogue knows stays raw, exactly
 * as that field's own line would.
 */
function fieldsListText(value: unknown, t: TranslateFn): string | null {
  const fields = fieldNamesOf(value);
  if (!fields) return null;
  return (
    fields
      .filter((field) => field.trim() !== "")
      .map((field) => auditFieldLabel(field, t))
      .join(", ") || "—"
  );
}

/** A unit or currency written beside a figure, never a line of its own. */
function isMeasureKey(key: string, snapshot: Record<string, unknown>): boolean {
  if (MEASURE_KEYS.has(key)) return true;
  return (
    key === "currency" &&
    (snapshot.purchase_price != null ||
      snapshot.total_cost != null ||
      snapshot.material_cost != null ||
      [snapshot.before, snapshot.after].some(
        (side) => isPlainObject(side) && "approval_threshold" in side,
      ))
  );
}

/** Keys an entry carries that are never a line of their own. */
const UNLISTED_KEYS: ReadonlySet<string> = new Set([
  OWNER_MODULE_KEY,
  // A scan session is not a record anybody can open by its id.
  "wms_session_id",
  // The purpose's own word, written beside its key: it is how `purpose`
  // reads, not a field of the record.
  PURPOSE_LABEL_KEY,
  // What an approval stands in front of is the entry's target, named in the
  // Target column by its number.
  APPROVAL_TARGET_KEY,
]);

/**
 * The snapshot's own fields, minus its identity and minus the two sides.
 *
 * What an entry came with, read the same way whether it is all an entry has
 * (a create) or context beside a change (which ingredient line moved). A
 * name hung beside a reference id is not one of those fields: it is how that
 * id reads, and it goes on the id's own line.
 */
function flatFields(
  snapshot: Record<string, unknown>,
  resolveId?: IdResolver,
  t?: TranslateFn,
  targetType?: string,
): AuditChange[] {
  const identity = identityKey(snapshot, targetType);
  const lines = Object.entries(snapshot)
    .filter(
      ([key, value]) =>
        key !== identity &&
        key !== "before" &&
        key !== "after" &&
        // The act is the row's badge; the snapshot's verb only tells the
        // journal which word that badge carries.
        !(
          key === "action" &&
          typeof value === "string" &&
          WORKFLOW_ACTIONS.has(value)
        ) &&
        // The same rule for the act a sales order, price list or order link
        // writes as `act`: the Action column names it from the same table.
        !(
          key === "act" &&
          typeof value === "string" &&
          (SALES_ACTS.has(value) || ORDER_LINK_ACTS.has(value))
        ) &&
        !UNLISTED_KEYS.has(key) &&
        !isMeasureKey(key, snapshot) &&
        !isReferenceLabel(key, snapshot) &&
        // A location a person makes is always an internal place; the stored
        // routing word says nothing to whoever named the shelf.
        !(key === "usage" && value === "internal") &&
        value !== null &&
        value !== undefined &&
        value !== "" &&
        !(typeof value === "number" && value === 0) &&
        !(isPlainObject(value) && Object.keys(value).length === 0) &&
        !(
          key === FIELD_DEFINITIONS_KEY &&
          Array.isArray(value) &&
          !value.length
        ),
    )
    .map(([key, value]) => ({
      path: key,
      from: null,
      to:
        referenceNameOf(snapshot, key, t) ??
        priceOf(snapshot, key) ??
        moneyOf(snapshot, key) ??
        purposeWord(snapshot, key, t) ??
        (key === FIELD_DEFINITIONS_KEY
          ? fieldDefinitionNames(value, t)
          : undefined) ??
        (key === FIELDS_KEY &&
        t &&
        (Array.isArray(value) || typeof value === "string")
          ? (fieldsListText(value, t) ?? "—")
          : (sessionStatusWord(key, value, t) ??
            leafText(key, value, resolveId, t))),
    }));
  return asTypedPriceMove(asStatusMove(lines), snapshot);
}

/**
 * A typed ingredient price has a before and an after written as two flat
 * keys. Shown as two unrelated lines the new price had no old one beside it;
 * one change reads the way every other price in the journal does.
 */
function asTypedPriceMove(
  lines: AuditChange[],
  snapshot: Record<string, unknown>,
): AuditChange[] {
  const hasBefore = "typed_unit_price_before" in snapshot;
  const hasAfter = "typed_unit_price_after" in snapshot;
  if (!hasBefore && !hasAfter) return lines;
  const before = snapshot.typed_unit_price_before;
  const after = snapshot.typed_unit_price_after;
  const asText = (value: unknown) =>
    value === null || value === undefined || value === ""
      ? null
      : String(value);
  const from = asText(before);
  const to = asText(after);
  if (from === null && to === null) return lines;
  return [
    ...lines.filter(
      (line) =>
        line.path !== "typed_unit_price_before" &&
        line.path !== "typed_unit_price_after",
    ),
    { path: "typed_unit_price", from, to: to ?? "—" },
  ];
}

/**
 * A status that moved, written flat as its old and new value, is one line
 * from one to the other. As two lines the new status would sit behind "Show
 * the whole change", leaving the row without what the record became.
 */
function asStatusMove(lines: AuditChange[]): AuditChange[] {
  const was = lines.find((line) => line.path === "old_status");
  const is = lines.find((line) => line.path === "new_status");
  if (!was || !is) return lines;
  return lines.flatMap((line) => {
    if (line === is) return [];
    return line === was
      ? [{ path: "status", from: was.to, to: is.to }]
      : [line];
  });
}

/**
 * A field's name as a person would say it.
 *
 * Three answers, asked in this order:
 *
 * 1. The module's own schema, when the entry belongs to a module's settings:
 *    the settings screen names each field by its ``title_key``, and a journal
 *    row reading "Allow admin self approve" said something the reader could
 *    not find anywhere in the interface. The key is resolved here, at reading
 *    time, so the entry itself stays in one language and reads back in
 *    whichever one the reader uses.
 * 2. The catalogue (`settings.audit.fields.<segment>`), when it has the word.
 * 3. The segment as the record wrote it — `min_quantity` — and not tidied into
 *    "Min quantity". Tidying it would give `storage_location_id` the shape
 *    "Storage location", which no reader can tell from a translated label, in
 *    a journal whose reader is Polish. A raw
 *    key says the one true thing — nobody has named this field in your
 *    language yet — and the gate beside this file
 *    (`scripts/check-audit-fields.mjs`) fails when the backend declares a key
 *    no catalogue knows, so the state is loud rather than plausible. The gate
 *    sees declared keys only, which is exactly why the last answer must not
 *    pretend: a field arriving as data has no declaration to be caught by.
 *
 * A nested path keeps its parents so `meta_data.nutrition.fat` still says
 * which document it came out of.
 */
/**
 * Fields the journal names with the word the product form uses, not a word of
 * its own: the journal said "Shelf / position" for what the form, the product
 * page and the export call "Shelf Location".
 */
export const NAMED_BY_THE_FORM: Record<string, string> = {
  shelf_location: "items:itemShelfLocation",
  // Keyed by path where the same word names other records' fields too: an
  // asset's notes read as the asset form and page call them.
  "meta_data.equipment.notes": "equipment:form.sections.notes",
};

/**
 * A product field the platform seeds (an asset's manufacturer, asset tag,
 * RAM), worded by the form that edits it; empty for any other key.
 */
function seededFieldWord(segment: string, t: TranslateFn): string {
  return t(`items:fields.${segment}`, { defaultValue: "" });
}

export function auditFieldLabel(
  path: string,
  t: TranslateFn,
  titles?: Record<string, string>,
): string {
  const titleKey = titles?.[path];
  if (titleKey) {
    const title = t(titleKey, { defaultValue: "" });
    if (title) return title;
  }
  return path
    .split(".")
    .map((segment, depth, segments) => {
      // Where a field is stored is no part of its name:
      // `meta_data.equipment.warranty_until` is the warranty date.
      const isContainer =
        segment === STORAGE_BLOCK_KEY ||
        (segment === "equipment" && segments[depth - 1] === STORAGE_BLOCK_KEY);
      if (isContainer && depth < segments.length - 1) return "";
      const byForm =
        NAMED_BY_THE_FORM[segments.slice(0, depth + 1).join(".")] ??
        NAMED_BY_THE_FORM[segment];
      return (
        (byForm && t(byForm, { defaultValue: "" })) ||
        t(`settings.audit.fields.${segment}`, { defaultValue: "" }) ||
        seededFieldWord(segment, t) ||
        segment
      );
    })
    .filter(Boolean)
    .join(" › ");
}

/**
 * The names a row gives its own fields, keyed by path.
 *
 * Two writers share the snapshot key `lines` and mean different things by it:
 * a production recipe counts its ingredients, a document or a purchase order
 * counts its lines. The catalogue holds one word per key, and the journal is
 * immutable, so the key cannot be split in the rows already written; the row's
 * target type is what tells the two apart. *moduleTitles* are the names a
 * module's settings give their fields, when the row is about one.
 */
export function auditFieldTitles(
  targetType: string,
  moduleTitles?: Record<string, string>,
  snapshot?: unknown,
): Record<string, string> | undefined {
  if (targetType === "maker_recipe") return moduleTitles;
  // A booking's `lines` are the equipment it promised, not the ingredients
  // or the document lines other writers mean by the same key.
  if (targetType === "rental_booking") {
    return {
      lines: "settings.audit.fields.rental_equipment",
      ...moduleTitles,
    };
  }
  if (targetType === "rental_kit") {
    return {
      members: "settings.audit.fields.rental_equipment",
      ...moduleTitles,
    };
  }
  if (targetType === "rental_block") {
    return {
      item_id: "settings.audit.fields.rental_equipment",
      ...moduleTitles,
    };
  }
  // A purchase order's edit holds the lines themselves; a document's count
  // holds a number. The value says which, so the label does not call a list
  // "Number of lines".
  const lines = holdsLineList(snapshot)
    ? "settings.audit.fields.order_lines"
    : "settings.audit.fields.line_count";
  return { lines, ...moduleTitles };
}

/** Whether the entry points at a category it does not name. */
export function hasUnnamedCategory(snapshot: unknown): boolean {
  if (!isPlainObject(snapshot)) return false;
  return [snapshot, snapshot.before, snapshot.after].some(
    (side) =>
      isPlainObject(side) &&
      typeof side.category_id === "string" &&
      referenceNameOf(side, "category_id") === null,
  );
}

/**
 * What a buffer rule's row is titled by: the model or the category the rule
 * is for. A category reads by its code, as on every other screen, and one the
 * entry holds only the id of is asked of the page.
 */
export function bufferRuleTitle(
  targetType: string,
  snapshot: unknown,
  resolveId: IdResolver,
  t: TranslateFn,
): string | null {
  if (targetType !== "rental_buffer_rule" || !isPlainObject(snapshot)) {
    return null;
  }
  const { model, category_id: categoryId } = snapshot;
  if (typeof model === "string" && model !== "") return model;
  if (typeof categoryId !== "string") return null;
  return (
    referenceNameOf(snapshot, "category_id", t) ??
    resolveId(categoryId, "category")
  );
}

function holdsLineList(snapshot: unknown): boolean {
  if (!isPlainObject(snapshot)) return false;
  return [snapshot, snapshot.before, snapshot.after].some(
    (side) => isPlainObject(side) && Array.isArray(side.lines),
  );
}
