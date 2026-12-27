import type { Item } from "@/types";
import { formatDate } from "@/utils/helpers";
import type { TFunction } from "i18next";

// Category names are persisted English literals. Static keys, so the
// unused-key gate sees them.
const CATEGORY_CODE_KEYS: Record<string, string> = {
  LAPTOP: "categories.codes.LAPTOP",
  DESKTOP: "categories.codes.DESKTOP",
  MONITOR: "categories.codes.MONITOR",
  PHONE: "categories.codes.PHONE",
  NETWORK_DEVICE: "categories.codes.NETWORK_DEVICE",
  PERIPHERAL: "categories.codes.PERIPHERAL",
  SERVER: "categories.codes.SERVER",
  OTHER_EQUIPMENT: "categories.codes.OTHER_EQUIPMENT",
};

/**
 * Structural rather than i18next's `TFunction`, so a component given `t` as a
 * plain prop (the dynamic-fields card) can pass it on.
 */
export type LabelTranslate =
  TFunction | ((key: string, fallback?: string) => string);

/** Both shapes accept (key, fallback); the union just cannot say so. */
function translate(t: LabelTranslate, key: string, fallback: string): string {
  return (t as (key: string, fallback?: string) => string)(key, fallback);
}

export function getCategoryLabel(
  t: LabelTranslate,
  category: { code?: string | null; name: string },
): string {
  const key = category.code ? CATEGORY_CODE_KEYS[category.code] : undefined;
  return key ? translate(t, key, category.name) : category.name;
}

/** Categories in the order of the names the reader sees, not the stored ones. */
export function sortByCategoryLabel<
  T extends { code?: string | null; name: string },
>(t: LabelTranslate, categories: readonly T[], language: string): T[] {
  return [...categories].sort((a, b) =>
    getCategoryLabel(t, a).localeCompare(getCategoryLabel(t, b), language),
  );
}

/** One the equipment module declares; an organization's own has no known code. */
export function isBuiltInCategory(category: { code?: string | null }): boolean {
  return Boolean(
    category.code &&
    Object.prototype.hasOwnProperty.call(CATEGORY_CODE_KEYS, category.code),
  );
}

/**
 * A category field's label. Built-in keys are translated under
 * `form.fields.<camelCaseKey>`, falling back to the core item catalogue (every
 * maintained language) for built-in categories only; any other field keeps the
 * label it was given.
 */
export function getFieldLabel(
  t: LabelTranslate,
  field: { key: string; label?: string | null },
  builtInCategory = true,
): string {
  const camel = field.key.replace(/_([a-z0-9])/g, (_, c: string) =>
    c.toUpperCase(),
  );
  const own = translate(t, `form.fields.${camel}`, "");
  if (own) return own;
  if (builtInCategory) {
    const core = translate(t, `items:fields.${field.key}`, "");
    if (core) return core;
  }
  return field.label ?? field.key;
}

export function getEquipmentMeta(item: Item) {
  const meta = item.metadata?.equipment as Record<string, unknown> | undefined;
  return {
    // The core column is what every write path fills and core search reaches; the
    // namespace covers older rows.
    serial_number:
      item.serial_number ?? (meta?.serial_number as string) ?? null,
    asset_tag: (meta?.asset_tag as string) ?? null,
    // A plain POST /items under an equipment category has no equipment namespace,
    // so status stays null and the badge says unknown.
    status: (meta?.equipment_status as string) ?? null,
    manufacturer: (meta?.manufacturer as string) ?? item.brand ?? null,
    model: (meta?.model as string) ?? null,
    /** The model this unit was created from, when it was created from one. */
    model_id: (meta?.model_id as string) ?? null,
    purchase_date: (meta?.purchase_date as string) ?? null,
    warranty_until: (meta?.warranty_until as string) ?? null,
    notes: (meta?.notes as string) ?? null,
  };
}

/**
 * An action gate, not a claim: an asset with no status is not called available,
 * but with no holder checkout is offered; the assignment service refuses what
 * cannot happen.
 */
export function checkoutOfferable(
  status: string | null,
  gone: boolean,
): boolean {
  return !gone && (status === null || status === "AVAILABLE");
}

/** No stock left (issued out, scrapped or consumed), whatever the status reads. */
export function isGone(item: { quantity?: number | string | null }): boolean {
  return item.quantity != null && Number(item.quantity) <= 0;
}

/** The register without retired assets; the overview's sentence and first tile share it. */
export function fleetSize(counts: {
  total_assets: number;
  retired: number;
}): number {
  return counts.total_assets - counts.retired;
}

/** Serial or tag that tells units of one model apart, in the asset table's order; null if neither. */
export function unitIdentifier(unit: {
  item_serial?: string | null;
  item_asset_tag?: string | null;
  item_barcode?: string | null;
}): string | null {
  return unit.item_serial ?? unit.item_asset_tag ?? unit.item_barcode ?? null;
}

export const fmt = formatDate;

/** Avoids "Dell Dell Latitude 5540" when the name already starts with the brand. */
export function formatModelDisplayName(model: {
  brand?: string | null;
  name: string;
}): string {
  const name = model.name.trim();
  const brand = (model.brand ?? "").trim();
  if (brand && name && !name.toLowerCase().startsWith(brand.toLowerCase())) {
    return `${brand} ${name}`;
  }
  return name || brand;
}

/** By display label under the UI language's collation, not byte order of the raw name. */
export function sortModelsForDisplay<
  T extends { brand?: string | null; name: string },
>(models: readonly T[], lang: string): T[] {
  const collator = new Intl.Collator(lang, {
    sensitivity: "base",
    numeric: true,
  });
  return [...models].sort((a, b) =>
    collator.compare(formatModelDisplayName(a), formatModelDisplayName(b)),
  );
}
