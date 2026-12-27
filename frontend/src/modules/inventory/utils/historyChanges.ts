import { SYSTEM_FIELDS } from "@/config/systemFields";
import {
  NAMED_BY_THE_FORM,
  auditChanges,
} from "@/modules/settings/utils/auditChanges";
import type { FieldDefinition, UomCategory } from "@/types";
import type { TranslateFn } from "@/types/i18n";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";

/** Just enough of i18next's `t` for a row of this timeline. */
type Translate = TranslateFn;

/**
 * `locationName` resolves the ids in MOVED and UPDATED rows; a location that is gone
 * falls back to a shortened id.
 */
interface ReadContext {
  t: Translate;
  locationName?: (id: string) => string | undefined;
  /** The record's own unit; a row's numbers are written in it. */
  unit?: HistoryUnit;
  /** The unit catalogue, to quote a price per the unit people buy in. */
  units?: UomCategory[];
}

/** The unit of the record the timeline belongs to. */
export interface HistoryUnit {
  symbol?: string | null;
  rounding?: string | null;
}

/** A history quantity: a string with the exact digits, or a number in older rows. */
type Amount = number | string;

/**
 * Written as the card writes it, with the record's unit, which the payload does not
 * carry. Without a unit the number stays bare but still localized.
 */
function amountText(amount: Amount, { t, unit }: ReadContext): string {
  return formatQuantityLocalized(t, amount, unit?.symbol, unit?.rounding);
}

type ChangeReader = (
  changes: Record<string, unknown>,
  ctx: ReadContext,
) => string;

const ASSET_FIELDS_PATH = "meta_data.equipment.";

/**
 * Human name for a field key in an UPDATED row, so no column name reaches the screen:
 * the item's field catalog, then the journal's shared one, then the tidied identifier.
 *
 * Nested paths keep their parents, except an asset's `meta_data.equipment`, which is
 * storage, not part of the names (as in the journal).
 */
function fieldDisplayName(key: string, t: Translate): string {
  // A path the journal words by the form is worded the same here (an asset's notes).
  const byForm = NAMED_BY_THE_FORM[key];
  const formWord = byForm ? t(byForm, { defaultValue: "" }) : "";
  if (formWord) return formWord;
  const assetField = key.startsWith(ASSET_FIELDS_PATH);
  const segments = (
    assetField ? key.slice(ASSET_FIELDS_PATH.length) : key
  ).split(".");
  return segments
    .map((segment, index) => {
      const sys = SYSTEM_FIELDS[segment] as
        Partial<FieldDefinition> | undefined;
      if (sys?.label) {
        const translated = t(sys.label, { defaultValue: "" });
        if (translated) return translated;
      }
      // A `meta_data` field is named by the form's catalogue entry. Only there: that
      // catalogue also holds form captions ("Unit (pcs, kg, …)") that are not field
      // names.
      if (segments[index - 1] === "meta_data" || (assetField && index === 0)) {
        const custom = t(`items:fields.${segment}`, { defaultValue: "" });
        if (custom) return custom;
      }
      const shared = t(`common:settings.audit.fields.${segment}`, {
        defaultValue: "",
      });
      if (shared) return shared;
      const words = segment.replace(/_id$/, "").replace(/_/g, " ").trim();
      return words ? words[0].toUpperCase() + words.slice(1) : segment;
    })
    .join(" › ");
}

/** The reason a write carried, said the way the rest of the app says it. */
function reasonText(reason: string, t: Translate): string {
  return t(`deletionReasons.${reason}`, { defaultValue: reason });
}

function readMoved(
  changes: Record<string, unknown>,
  { t, locationName }: ReadContext,
): string {
  const nameOf = (id: string | undefined) =>
    id ? (locationName?.(id) ?? id.slice(0, 8)) : undefined;
  const from = nameOf(changes.from as string | undefined);
  const to = nameOf(changes.to as string | undefined);
  if (from && to) return `${from} → ${to}`;
  if (from) return `${t("items:history.from")}: ${from}`;
  if (to) return `${t("items:history.to")}: ${to}`;
  return "";
}

function readQuantityChanged(
  changes: Record<string, unknown>,
  ctx: ReadContext,
): string {
  const { t } = ctx;
  const oldQty = changes.old as Amount | undefined;
  const newQty = changes.new as Amount | undefined;
  const parts: string[] = [];
  if (oldQty !== undefined && newQty !== undefined) {
    parts.push(`${amountText(oldQty, ctx)} → ${amountText(newQty, ctx)}`);
  }
  // The reason the write carried, as the journal shows it: a stock take correction
  // names itself and, if picked, the code for what the count found.
  const reason = changes.reason as string | undefined;
  if (reason) {
    // A run's reason code has no number, and two runs on one day would read the same.
    const run = changes.production_order_number as string | undefined;
    const label = t(`common:settings.audit.reasons.${reason}`, {
      defaultValue: reason,
    });
    parts.push(run ? `${label} ${run}` : label);
  }
  const discrepancyCode = changes.discrepancy_reason_code as string | undefined;
  if (discrepancyCode) {
    parts.push(
      t(`stock_takes:reasons.discrepancy.codes.${discrepancyCode}`, {
        defaultValue: discrepancyCode,
      }),
    );
  }
  // What the caller wrote about why, beside the code for how it was written.
  const reasonWords = changes.reason_text as string | undefined;
  if (reasonWords) parts.push(`„${reasonWords}"`);
  return parts.join(" · ");
}

/** How much left, why, and what the person typed: the reason is what explains the row. */
function removalText(
  quantity: Amount | undefined,
  reason: string | undefined,
  notes: string | undefined,
  ctx: ReadContext,
): string {
  const { t } = ctx;
  const parts: string[] = [];
  if (quantity !== undefined) parts.push(amountText(quantity, ctx));
  if (reason) parts.push(reasonText(reason, t));
  if (notes) parts.push(`„${notes}"`);
  return parts.join(" · ");
}

/** A quantity leaving the shelf: USED or DISPOSED. */
function readRemoval(
  changes: Record<string, unknown>,
  ctx: ReadContext,
): string {
  return removalText(
    changes.qty as Amount | undefined,
    changes.reason as string | undefined,
    changes.notes as string | undefined,
    ctx,
  );
}

/** A deletion carries the same three things as a consumption, under another key. */
function readDeleted(
  changes: Record<string, unknown>,
  ctx: ReadContext,
): string {
  return removalText(
    changes.old_quantity as Amount | undefined,
    changes.reason as string | undefined,
    changes.notes as string | undefined,
    ctx,
  );
}

/**
 * Where the record came back from and why it had gone. The deletion time is skipped:
 * the row above already shows it.
 */
function readRestored(
  changes: Record<string, unknown>,
  { t }: ReadContext,
): string {
  const parts = [t("items:history.restoredFromArchive")];
  const previous = changes.previous_deletion_reason as string | undefined;
  if (previous) parts.push(reasonText(previous, t));
  return parts.join(" · ");
}

/**
 * Only the amount is worth a line: the time is on the row and the split record is a
 * UUID.
 */
function readOpened(
  changes: Record<string, unknown>,
  ctx: ReadContext,
): string {
  const { t } = ctx;
  const left = changes.left as Amount | undefined;
  if (left === undefined) return "";
  if (Number(left) === 0) return t("items:history.openedNothingLeft");
  const unit = changes.left_unit as string | undefined;
  // An amount sent without a unit is in the record's own.
  return t("items:history.openedLeft", {
    amount: unit
      ? formatQuantityLocalized(t, left, unit)
      : amountText(left, ctx),
  });
}

/** The reason a row carries when it records a unit chosen over the product's own. */
export const UNIT_CHOSEN_REASON = "unit_chosen_over_template";

/** What was typed, in which unit, and what the record kept. */
function readUnitChosen(
  changes: Record<string, unknown>,
  { t }: ReadContext,
): string {
  const kept = changes.template_uom as string | undefined;
  const chosen = changes.chosen_uom as string | undefined;
  const entered = changes.entered_quantity as Amount | undefined;
  const keptQuantity = changes.kept_quantity as Amount | undefined;
  if (entered !== undefined && keptQuantity !== undefined) {
    return t("items:history.unitChosen.entered", {
      entered: formatQuantityLocalized(t, entered, chosen),
      kept: formatQuantityLocalized(t, keptQuantity, kept),
    });
  }
  return t("items:history.unitChosen.unit", {
    chosen_unit: chosen ?? "—",
    template_unit: kept ?? "—",
  });
}

function readCreated(
  changes: Record<string, unknown>,
  ctx: ReadContext,
): string {
  if (changes.reason === UNIT_CHOSEN_REASON)
    return readUnitChosen(changes, ctx);
  // Creations record `initial_quantity`; a writer naming its own amount sends
  // `quantity`.
  const qty = (changes.initial_quantity ?? changes.quantity) as
    Amount | undefined;
  // `count` only picks the plural form; the number is printed with the record's unit.
  const parts: string[] = [];
  if (qty !== undefined) {
    parts.push(
      ctx.t("items:history.createdWith", {
        count: Number(qty),
        amount: amountText(qty, ctx),
      }),
    );
  }
  if (changes.reason === "mcp_create") {
    parts.push(ctx.t("common:settings.audit.reasons.mcp_create"));
  }
  return parts.join(" · ");
}

/**
 * A scan-created row names the label code, barcode and photo it wrote, never a
 * quantity. With none of them it stays empty: the label already says "Created via
 * scan".
 */
function readCreatedViaScan(
  changes: Record<string, unknown>,
  { t }: ReadContext,
): string {
  const labelCode = changes.label_code as string | undefined;
  if (labelCode) {
    return t("items:history.createdViaScan.label", { code: labelCode });
  }
  const barcode = changes.barcode as string | undefined;
  if (barcode) {
    return t("items:history.createdViaScan.barcode", { code: barcode });
  }
  if (changes.via_vision_ai) {
    return t("items:history.createdViaScan.photo");
  }
  return "";
}

/**
 * An update lists only the changed fields with both values, through the difference
 * engine the journal uses: the edit sheet PUTs the whole record.
 */
function updatedFields(
  changes: Record<string, unknown>,
  { t, locationName, units }: ReadContext,
): string[] {
  const oldValues = changes.old as Record<string, unknown> | null;
  const newValues = changes.new as Record<string, unknown> | null;
  // Words as the journal does: booleans and enum codes through the catalogues. An id
  // with no recorded name goes to `locationName`, and an unnameable one reads as a
  // dash.
  const resolve = (id: string) => locationName?.(id) ?? "";
  return auditChanges(
    { before: oldValues ?? {}, after: newValues ?? {} },
    "UPDATED",
    resolve,
    t,
    undefined,
    units,
  ).map(
    (change) =>
      `${fieldDisplayName(change.path, t)}: ${change.from ?? "—"} → ${change.to}`,
  );
}

function readUpdated(
  changes: Record<string, unknown>,
  ctx: ReadContext,
): string {
  return updatedFields(changes, ctx).join(" · ");
}

/**
 * A scan that added stock to an existing record: the barcode and the numbers it moved.
 */
function readQuantityIncreasedViaScan(
  changes: Record<string, unknown>,
  ctx: ReadContext,
): string {
  const { t } = ctx;
  const oldQty = changes.old_quantity as Amount | undefined;
  const newQty = changes.new_quantity as Amount | undefined;
  const increment = changes.increment as Amount | undefined;
  const parts: string[] = [];
  if (oldQty !== undefined && newQty !== undefined) {
    let step = `${amountText(oldQty, ctx)} → ${amountText(newQty, ctx)}`;
    if (increment !== undefined) step += ` (+${amountText(increment, ctx)})`;
    parts.push(step);
  }
  const barcode = changes.barcode as string | undefined;
  if (barcode) {
    parts.push(
      t("items:history.quantityIncreasedViaScan.barcode", { code: barcode }),
    );
  }
  return parts.join(" · ");
}

/** The last resort: a row written by something this reader does not know. */
function readUnknown(changes: Record<string, unknown>): string {
  return Object.entries(changes)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join(", ");
}

/**
 * UNKNOWN means "no status" and reads as a dash. Real states use the asset timeline's
 * words.
 */
function readStatusChanged(
  changes: Record<string, unknown>,
  { t }: ReadContext,
): string {
  const side = (value: unknown) =>
    typeof value === "string" && value !== "UNKNOWN"
      ? t(`equipment:status.${value.toLowerCase()}`, { defaultValue: value })
      : "—";
  return `${side(changes.old_status)} → ${side(changes.new_status)}`;
}

export const READERS: Record<string, ChangeReader> = {
  MOVED: readMoved,
  QUANTITY_CHANGED: readQuantityChanged,
  USED: readRemoval,
  DISPOSED: readRemoval,
  CREATED: readCreated,
  CREATED_VIA_SCAN: readCreatedViaScan,
  QUANTITY_INCREASED_VIA_SCAN: readQuantityIncreasedViaScan,
  DELETED: readDeleted,
  RESTORED: readRestored,
  UPDATED: readUpdated,
  STATUS_CHANGED: readStatusChanged,
  OPENED: readOpened,
};

/**
 * Actions whose row shows only the action label. Every backend `ItemAction` must appear
 * here or in `READERS`; the contract test enforces it.
 */
export const LABEL_ONLY_ACTIONS: ReadonlySet<string> = new Set();

/**
 * One line under the action naming what changed: places by name, the reason with the
 * quantity, an update by the fields that moved.
 */
export function parseChanges(
  action: string,
  changes: Record<string, unknown> | null,
  t: Translate,
  locationName?: (id: string) => string | undefined,
  unit?: HistoryUnit,
  units?: UomCategory[],
): string {
  if (!changes) return "";
  return (READERS[action] ?? readUnknown)(changes, {
    t,
    locationName,
    unit,
    units,
  });
}

/**
 * The heading of a row a file import wrote: the file, so it does not read as typed by
 * hand. `null` for any other row.
 */
export function importTitle(
  changes: Record<string, unknown> | null,
  t: Translate,
): string | null {
  const file = changes?.import_file;
  return typeof file === "string" && file !== ""
    ? t("items:history.importedFrom", { file })
    : null;
}

/**
 * For a screen with a line each: one line per edited field, any other row as one line.
 */
export function historyLines(
  action: string,
  changes: Record<string, unknown> | null,
  t: Translate,
  locationName?: (id: string) => string | undefined,
  unit?: HistoryUnit,
  units?: UomCategory[],
): string[] {
  if (action === "UPDATED" && changes) {
    return updatedFields(changes, { t, locationName, units });
  }
  const line = parseChanges(action, changes, t, locationName, unit, units);
  return line ? [line] : [];
}

const ID_SHAPE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every id-shaped string a row's changes mention, wherever it nests. */
export function idsIn(value: unknown): string[] {
  if (typeof value === "string") return ID_SHAPE.test(value) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(idsIn);
  if (value && typeof value === "object") {
    return Object.values(value).flatMap(idsIn);
  }
  return [];
}
