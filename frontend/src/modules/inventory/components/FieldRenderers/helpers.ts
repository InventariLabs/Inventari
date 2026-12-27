import { FieldDefinition } from "@/types";
import { logger } from "@/utils/logger";

/**
 * True when i18next found a translation. On a miss it echoes the key with the `ns:`
 * prefix stripped, so compare against both shapes.
 */
function isResolved(key: string, translated: string): boolean {
  const bare = key.includes(":") ? key.split(/:(.+)/)[1] : key;
  return translated !== key && translated !== bare;
}

/**
 * True for an i18n key or code identifier: custom free-text labels survive verbatim,
 * dotted and camelCase ones must not reach the UI.
 */
function looksLikeKey(value: string): boolean {
  if (!/^[A-Za-z][\w.:-]*$/.test(value)) return false;
  return value.includes(".") || value.includes(":") || /[a-z][A-Z]/.test(value);
}

export function getPlaceholder(
  field: FieldDefinition,
  unit?: string,
  tDyn?: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (!tDyn) return field.placeholder || "";

  if (field.placeholder) {
    const translated = String(tDyn(field.placeholder));
    if (isResolved(field.placeholder, translated)) return translated;
    // An unresolved key is a config bug: an empty placeholder beats showing the key.
    return looksLikeKey(field.placeholder) ? "" : field.placeholder;
  }

  const nestedKey = `items:placeholders.${field.key}`;
  const translated = String(tDyn(nestedKey));
  if (isResolved(nestedKey, translated)) return translated;

  if (field.key === "quantity") {
    const u = unit || "pcs";
    const decimalKeys = ["kg", "l"];
    const smallKeys = ["g", "ml"];
    const example = decimalKeys.includes(u)
      ? "items:placeholders.quantityDecimal"
      : smallKeys.includes(u)
        ? "items:placeholders.quantitySmall"
        : "items:placeholders.quantity";
    return String(tDyn(example, { defaultValue: "" }));
  }

  return "";
}

export function getLabel(
  field: FieldDefinition,
  tDyn?: (key: string, opts?: Record<string, unknown>) => string,
): string {
  const label = field.label ?? "";
  if (!tDyn) return label || "";

  // A system field's label is platform copy keyed by the field (items:fields.<key>),
  // whatever language seeded it. A user field's label is their own words.
  if (field.is_system) {
    const byKey = `items:fields.${field.key}`;
    const translated = String(tDyn(byKey));
    if (isResolved(byKey, translated)) return translated;
  }

  if (label.includes(":")) {
    const translated = String(tDyn(label));
    if (isResolved(label, translated)) return translated;
  } else {
    const itemsKey = `items:${label}`;
    const translated = String(tDyn(itemsKey));
    if (isResolved(itemsKey, translated)) return translated;

    const commonResult = String(tDyn(label, { ns: "common" }));
    if (isResolved(label, commonResult)) return commonResult;
  }

  // Last resort for key-like labels; warn, as it hides a missing i18n key or unsaved
  // label. A plain word ("Brand") is a valid label.
  if (looksLikeKey(label)) {
    logger.warn(
      "[getLabel] No i18n key for field label that looks like a code identifier:",
      label,
      "(field.key:",
      field.key,
      "). Falling back to items:untitledField. Add the missing key or fix the field's label.",
    );
    return String(
      tDyn("items:untitledField", { defaultValue: "Untitled field" }),
    );
  }

  return label;
}

/** The stored file's name, or null when the value is not a stored file's address. */
export function storedFileName(value: unknown): string | null {
  const address = String(value ?? "");
  if (!address.startsWith("/uploads/") && !address.startsWith("http"))
    return null;
  return address.split("/").pop() || address;
}
