/** FNC1 as a GS1 code carries it between two of its elements. */
export const GS1_SEPARATOR = "\x1d";

/**
 * Whether a key press is a keyboard-wedge scanner typing that separator.
 *
 * A keyboard has no key for it, so a scanner sends Ctrl+] — which puts no
 * character into a field. Read by the key's place, because the layout decides
 * what that place is called.
 */
export function isSeparatorKey(event: {
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  key: string;
  code: string;
}): boolean {
  if (!event.ctrlKey || event.altKey || event.metaKey) return false;
  return event.code === "BracketRight" || event.key === "]";
}

/**
 * A camera's reading without the marks of a GS1 code: the symbology
 * identifier in front and the separators between elements. It is what a text
 * field takes, which can show neither.
 */
export function withoutGs1Marks(reading: string): string {
  return reading.replace(/^\](C1|d2|Q3)/, "").replaceAll(GS1_SEPARATOR, "");
}
