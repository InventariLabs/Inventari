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
 * A date or a timestamp, as the backend writes them. Deliberately narrow:
 * `2026` is a number and `2026-09` a period. `Date.parse` has to agree as well,
 * because the pattern alone accepts `2026-13-45`.
 */
const ISO_DATE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** A code the backend chose — `ALL`, `STORAGE`, `PENDING_RETRY`. */
const ENUM_CODE_PATTERN = /^[A-Z][A-Z0-9_]*$/;

/**
 * A Decimal column's value: it crosses the wire as a string in the store's
 * scale (`2.000`, `-0.500`).
 */
const DECIMAL_STRING_PATTERN = /^-?\d+\.\d+$/;

/**
 * How deep the walk goes before a value is printed whole. A product's
 * `meta_data` from a food database nests three levels.
 */
const MAX_DEPTH = 4;

/**
 * The keys a snapshot names its own record by; a purchase order writes
 * `number`, never `name`. The Target column takes the first one present, so
 * that key is not also a change line. The other stays one: an order link entry
 * names the customer and the order.
 */
const IDENTITY_KEYS = ["name", "number"] as const;

/**
 * A document is named by its number: a `name` in its entry is the product the
 * entry is about, a change line like any other.
 */
const DOCUMENT_IDENTITY_KEYS = ["number", "name"] as const;

/**
 * The key a product entry names its owning module under. The Target column
 * shows it as the kind of record, so it is not a change line.
 */
const OWNER_MODULE_KEY = "module_name";

/**
 * The key an update's snapshot lists its moved fields under, as names (`fields:
 * ["brand"]`). They read through the change lines' catalogue; a name it lacks,
 * or any name without a translator, stays raw.
 */
const FIELDS_KEY = "fields";

/** The column a record keeps its modules' own fields in. */
const STORAGE_BLOCK_KEY = "meta_data";

/** The approval entry's own target descriptor (`{type, id, number}`). */
const APPROVAL_TARGET_KEY = "approves";

/**
 * The acts a rental booking writes in a snapshot's `action` beside an UPDATE
 * row. The Action column words them, so the Detail column leaves out the code.
 */
const WORKFLOW_ACTIONS: ReadonlySet<string> = new Set([
  "PICKUP",
  "RETURN",
  "EXTEND",
  "CANCEL",
]);

/**
 * The acts a sales order or price list writes in a snapshot's `act`. The Action
 * column words them, so the Detail column leaves out the code.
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
 * UPDATE row, worded and hidden like a sales order's.
 */
const ORDER_LINK_ACTS: ReadonlySet<string> = new Set([
  "issued",
  "replaced",
  "switched_off",
  "sent",
  "order_received",
  "order_withdrawn",
]);

/** How a snapshot names its own record, or null when it does not. */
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

/**
 * A name for an id, or null when the page knows none.
 *
 * *kind* is what the field refers to (`storage_location` for
 * `storage_location_id`), and undefined for a value that is not a reference, so
 * an answer can only be a name of that kind.
 */
export type IdResolver = (uuid: string, kind?: string) => string | null;

/**
 * The journal's target type for the kind a snapshot field names, where the two
 * are spelled differently.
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
 * The reference kind a field names (`organization` for `organization_id`), or
 * undefined for a field like `reason`.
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
 * The references the app names by code, keyed by the reference's base. A seeded
 * category is stored under its English name (`Dairy`), while every screen reads
 * it through its code, so the journal does too.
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
 * The name the snapshot recorded beside a reference id, or null. It is the id's
 * label, not a change of its own.
 *
 * Where the snapshot also carries the reference's code and the app reads that
 * reference by code, the code's label wins; a code no catalogue knows falls
 * back to the recorded name.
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
  // A unit is recorded by its symbol (`pcs`) and printed in the interface
  // language (`szt.`). One the organization made has no translation and stays
  // as it is.
  if (t && recorded && (base === "uom" || base.endsWith("_uom"))) {
    return unitLabel(t, recorded);
  }
  return recorded;
}

/**
 * A price as money, when the entry carries its currency beside it. Without one
 * the caller keeps the bare number: a guessed currency may not be the one the
 * price was typed in.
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
 * A purchase price per the unit the product page quotes it in, from one side of
 * an entry. The stored figure is per the record's own unit, which an edit names
 * `price_unit` and a new record `quantity_unit`. Null where the side names no
 * money or no unit.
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
 * A quantity with its unit and a price as money per unit, where the entry says
 * what they are in; the bare number where it does not.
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
  // piece then reads in that measure, as in the product list.
  const pieceSize = Number(text("piece_measure"));
  const pieceUnit = text("piece_measure_unit");
  const recordedSide = (side: "before" | "after") => {
    const record = snapshot[side];
    return isPlainObject(record) ? record.quantity : undefined;
  };
  // The price's unit is read with the price; a changed one shows as the change
  // of unit.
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
      // The line holds the number as the reader writes it, but money is
      // formatted from the recorded one.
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
 * An absent side is an empty record, so the walk can name the fields of one
 * that just appeared. An array beside a record is a value, so null.
 */
function absentAsEmpty(value: unknown): Record<string, unknown> | null {
  if (isPlainObject(value)) return value;
  return value === null || value === undefined ? {} : null;
}

/**
 * A value as the journal shows it. The CSV export writes the snapshot itself,
 * so none of this changes the evidence.
 *
 * - Floats are rounded: a 32-bit float reads back as `1.7999999523162842`.
 * - An ISO date or timestamp uses the formatter of the date column.
 * - A value in capitals is a backend code (`ALL`, `CONFIRMED`), worded from the
 *   catalogue; one the catalogue lacks stays as it is.
 * - A UUID is shortened unless the page can name it; *kind* says what it refers
 *   to, so the name can only be of that kind.
 * - A nested record reads as its fields, each under its journal name.
 */
export function formatAuditValue(
  value: unknown,
  resolveId?: IdResolver,
  t?: TranslateFn,
  kind?: string,
): string {
  if (Array.isArray(value)) {
    // Commas separate a record's own fields, so records need another mark.
    const separator = value.some(isPlainObject) ? "; " : ", ";
    return (
      value
        .map((item) => formatAuditValue(item, resolveId, t, kind))
        .join(separator) || "—"
    );
  }
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") {
    // The catalogue words a boolean like an enum code; without the word the raw
    // literal stays.
    const word = t?.(`common:settings.audit.values.${value ? "YES" : "NO"}`, {
      defaultValue: "",
    });
    if (word) return word;
    return String(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return String(value);
    // `toPrecision`, because a fixed number of decimals would flatten a small
    // value (0.0001234) to zero.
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
    // A day is not a moment: `2026-01-01` formatted as a timestamp would show a
    // midnight nobody recorded.
    return text.includes("T") ? formatDateTime(text) : formatDate(text);
  }
  if (DECIMAL_STRING_PATTERN.test(text)) {
    // In the reader's format, without the store's scale ("2.000").
    return formatQuantityLocale(text);
  }
  if (ENUM_CODE_PATTERN.test(text)) {
    // The namespace is explicit because a caller's `t` may be bound to another
    // one (the item card uses `items`), where the word would not be found.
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
 * What the backend writes for a changed secret, whose value the journal does
 * not carry. Two identical masks would read as no change and drop the line.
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
 * The owning screens' own dictionaries (`equipment:status.*`,
 * `settings.organization.memberRoles.*`), so a status reads the same there and
 * here. An empty answer leaves the code as the record wrote it.
 */
const VALUE_RESOLVERS: Record<
  string,
  (t: TranslateFn, code: string) => string
> = {
  profile_id: (t, code) => auditProfileName(t, code, ""),
  focus_module: (t, code) => auditModuleName(t, code, ""),
  // The module a copied layout belongs to: the name its card carries.
  module: (t, code) => auditModuleName(t, code, ""),
  // A category's tag names the module it belongs to; one that names no module
  // stays as written.
  context_tag: (t, code) => auditModuleName(t, code, ""),
  equipment_status: (t, code) =>
    t(`equipment:status.${code.toLowerCase()}`, { defaultValue: "" }),
  // The condition an asset came back in: the words the return dialog offers.
  condition: (t, code) =>
    t(`equipment:assignments.condition_${code.toLowerCase()}`, {
      defaultValue: "",
    }),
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
  // own; the archive words the same code from `reasons`.
  deletion_reason: (t, code) =>
    t(`common:settings.audit.reasons.${code}`, { defaultValue: "" }),
  // The journal writes the act in lowercase (`requested`, `approved`,
  // `rejected`), not a capitalised code.
  approval: (t, code) =>
    t(`common:settings.audit.values.approval_${code}`, { defaultValue: "" }),
  // A partner's kind. A document's type shares the field name; the partners
  // file has no word for it, so it falls through to the journal's own values.
  type: (t, code) => t(`partners:types.${code}`, { defaultValue: "" }),
  // A code the counting screen has no word for (an order line's shortage) falls
  // through to the journal's own values.
  discrepancy_code: (t, code) => mappedWord(t, DISCREPANCY_CODE_KEYS, code),
  // What kind of maintenance was done: the words the maintenance form offers.
  maintenance_type: (t, code) => mappedWord(t, MAINTENANCE_TYPE_KEYS, code),
  // How an inspection ended: the words the recording form offers.
  inspection_result: (t, code) => mappedWord(t, INSPECTION_RESULT_KEYS, code),
  // What a person reported on an attestation: the attestation screen's words.
  dispute_type: (t, code) => mappedWord(t, DISPUTE_TYPE_KEYS, code),
  // A service block's author. Other writers use the key for a source of data,
  // which stays as written.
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
 * `reorder-rule`, `pricelist`, `workflow:<target type>`. A subject without a
 * word stays as it was written.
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
 * An order line as the journal writes it (`_line_state` in the purchase-orders
 * journal): the name and quantity always, the rest only when the line has it.
 * It is stored as data so each reader gets it in their own language.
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
 * The fields that hold module names, one or many: the sets a profile switch
 * enabled and disabled, and the set onboarding starts an organization with.
 */
const MODULE_LIST_FIELDS: ReadonlySet<string> = new Set([
  "enabled_modules",
  "enabled",
  "disabled",
]);

/**
 * A module's name as the module catalogue prints it (docs/MODULE_NAMES.md), or
 * *fallback* when the catalogue has none (a community module). `core` is the
 * one entry with `title` instead of `name`.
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
 * How a leaf value reads on a journal line: formatAuditValue, except for the
 * writer's sentinels and the owning screens' dictionaries.
 *
 * The equipment status UNKNOWN, still in older rows, reads as no status before;
 * a replaced secret as the fact that it was replaced; a missing value as a
 * dash.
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
    // A key's permissions, by the labels its dialog shows: first the page's
    // permission catalogue (`resolveId` with the kind "permission"), then this
    // module's own wording. One without either stays as issued.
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
    // A select field stores the option as written ("Yes"). A field the platform
    // seeds has a catalogue entry for each option; one the organization made
    // does not, and stays as written.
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
 * `<field>_<value>`. Lowercase codes (`usage: internal`) are not worded by
 * `formatAuditValue`, so they need their field:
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
 * A stock take's status in the words of its own screen. Stored in lowercase
 * (`in_progress`), it never matches the catalogue's capitalised codes.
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
 * The units a return brought back, stored as `{name, condition, note}`, each
 * with its condition in the equipment screens' words.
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

/**
 * The `lines` of an order entry, or what did not arrive when it closed. Null
 * when the value is not that shape (a recipe counts its lines; an old entry
 * holds text).
 */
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
  // A system field is stored under its English label; the field builder names
  // it from `items:fields.<key>`, and so does the journal.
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
 * matched by key. Null when a side is not a list of definitions, so the generic
 * walk still applies.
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
  // The same fields in another order: say so, rather than printing both lists
  // as JSON.
  if (!lines.length && was.map(keyOf).join("\n") !== is.map(keyOf).join("\n")) {
    lines.push(t("common:settings.audit.fieldDefinitions.reordered"));
  }
  return lines.length
    ? { path: FIELD_DEFINITIONS_KEY, from: null, to: lines.join("; ") }
    : null;
}

/**
 * The fields in a flat snapshot (a deletion keeps the list as it stood),
 * without a verb: nothing was added by it. Null when the value is not a list of
 * definitions.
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
  // An absent side counts as an empty record: a nested setting written for the
  // first time arrives as `null → {api_key}`, and would otherwise be printed
  // whole as JSON. The same holds when a value is cleared.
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
      // The name is read on its id's line, not printed as a change of its own.
      if (
        isReferenceLabel(key, beforeFields) ||
        isReferenceLabel(key, afterFields)
      )
        continue;
      // `before`/`after` are the envelope's own names. Down here they mean a
      // nested snapshot wrapped its own two sides, which is the journal's
      // structure, not the record's.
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
  // Not a change: `name: X → X`, which older entries still carry, or an empty
  // value turning into another empty value.
  if (was === is || (isEmptyValue(was) && isEmptyValue(is))) return;
  out.push({ path: prefix, from: was, to: is });
}

/**
 * A restore's lines. The badge already says the deletion mark came off, and the
 * reason of the deletion is a fact, not a value that moved to nothing.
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

/**
 * What an entry records, one line per leaf that moved, so a product's nutrition
 * document is never printed whole on both sides of the arrow.
 *
 * With *t*, a reference the app reads by code is printed in the word that code
 * resolves to.
 */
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
    // The fields beside the two sides say which part of the record moved (which
    // ingredient line of a recipe), so they come after the changes, read like a
    // create's fields. One the diff already names is left out: a webhook's
    // update carries `url` flat beside the sides.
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
  // A flat snapshot is not only a create's: a closed stock take, a confirmed
  // document or a skipped approval stage also records what happened that way.
  return flatFields(snapshot, resolveId, t, targetType);
}

/**
 * The snapshot without the storage block in its list of moved fields, once the
 * diff names what moved inside it: "Fields: Additional data" would only repeat
 * those lines.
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
 * A scan session's status, in the reader's word. The journal stores it in
 * lowercase (`active`, `cancelled`), which `formatAuditValue` does not word, so
 * it is kept under `wms_session_<status>`. One without an entry stays as
 * written.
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
 * An AI binding's purpose in the words its module gave it ("Read a product from
 * a photo"), from the label key beside `vision.extract`. Null when the entry
 * has none (an older one) or the catalogue has no word.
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
 * The fields a writer says moved, in the reader's words. The item update writes
 * a list, the sales order and terms writers one comma-joined string. A name no
 * catalogue knows stays raw.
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
  // The word `purpose` reads by, not a field of the record.
  PURPOSE_LABEL_KEY,
  // The approval's target, named in the Target column by its number.
  APPROVAL_TARGET_KEY,
]);

/**
 * The snapshot's own fields, minus its identity and minus the two sides: all of
 * a create's entry, or context beside a change. A name recorded beside a
 * reference id goes on the id's own line.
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
        // The row's badge words the act.
        !(
          key === "action" &&
          typeof value === "string" &&
          WORKFLOW_ACTIONS.has(value)
        ) &&
        // The same for the act a sales order, price list or order link writes
        // as `act`.
        !(
          key === "act" &&
          typeof value === "string" &&
          (SALES_ACTS.has(value) || ORDER_LINK_ACTS.has(value))
        ) &&
        !UNLISTED_KEYS.has(key) &&
        !isMeasureKey(key, snapshot) &&
        !isReferenceLabel(key, snapshot) &&
        // A location a person makes is always internal, so the stored routing
        // word tells them nothing.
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
 * A typed ingredient price, written as two flat keys, joined into one change
 * from the old price to the new.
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
 * A status written flat as its old and new value, joined into one line. As two
 * lines the new status would sit behind "Show the whole change".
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
 * Fields the journal names with the word the product form uses, so the reader
 * finds the same label on both screens.
 */
export const NAMED_BY_THE_FORM: Record<string, string> = {
  shelf_location: "items:itemShelfLocation",
  // By path, because the same word names other records' fields too.
  "meta_data.equipment.notes": "equipment:form.sections.notes",
};

/**
 * A product field the platform seeds (an asset's manufacturer, asset tag, RAM),
 * worded by the form that edits it; empty for any other key.
 */
function seededFieldWord(segment: string, t: TranslateFn): string {
  return t(`items:fields.${segment}`, { defaultValue: "" });
}

/**
 * A field's name, from the first of these that has one:
 *
 * 1. The module's own schema (`title_key`), when the entry belongs to a
 *    module's settings, so the row uses the settings screen's name.
 * 2. The word the product form uses (`NAMED_BY_THE_FORM`).
 * 3. The catalogue (`settings.audit.fields.<segment>`), then the word of a
 *    seeded product field.
 * 4. The segment as the record wrote it, `min_quantity`. Do not tidy it into
 *    "Min quantity", which would pass for a translated label. The gate
 *    `scripts/check-audit-fields.mjs` fails on a key the backend declares and
 *    no catalogue knows, but a field arriving as data has no declaration.
 *
 * A nested path keeps its parents, so `meta_data.nutrition.fat` still says
 * which document it came from.
 */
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

const RENTAL_PRICE_TITLES: Record<string, string> = {
  hour: "settings.audit.fields.rental_price_hour",
  day: "settings.audit.fields.rental_price_day",
  extra_day: "settings.audit.fields.rental_price_extra_day",
  week: "settings.audit.fields.rental_price_week",
  month: "settings.audit.fields.rental_price_month",
  deposit_amount: "settings.audit.fields.rental_deposit_amount",
  deposit_percent: "settings.audit.fields.rental_deposit_percent",
  late_fee: "settings.audit.fields.rental_late_fee",
};

/**
 * The names a row gives its own fields, keyed by path.
 *
 * Two writers share the snapshot key `lines`: a production recipe counts its
 * ingredients, a document or a purchase order its lines. The journal is
 * immutable, so the key cannot be split; the row's target type tells the two
 * apart. *moduleTitles* are the names a module's settings give their fields,
 * when the row is about one.
 */
export function auditFieldTitles(
  targetType: string,
  moduleTitles?: Record<string, string>,
  snapshot?: unknown,
): Record<string, string> | undefined {
  if (targetType === "maker_recipe") return moduleTitles;
  // A booking's `lines` are the equipment it promised.
  if (targetType === "rental_booking") {
    return {
      lines: "settings.audit.fields.rental_equipment",
      previous: "settings.audit.fields.rental_previous_price",
      kept: "settings.audit.fields.rental_deposit_kept",
      ...moduleTitles,
    };
  }
  if (targetType === "rental_price_rule") return RENTAL_PRICE_TITLES;
  if (targetType === "rental_terms") {
    return { body: "settings.audit.fields.rental_terms_body" };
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
  // A purchase order's edit holds the lines themselves, a document's entry
  // their count.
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
 * What a buffer rule's row is titled by: the model or the category it is for. A
 * category reads by its code; one the entry holds only the id of is asked of
 * the page.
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
