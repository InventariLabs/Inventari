import type { AriaAttributes } from "react";

/**
 * Whether a field is drawn as invalid: it carries a message of its own, or
 * the form that writes its own message marked it with `aria-invalid`.
 */
export function isMarkedInvalid(
  error: string | undefined,
  ariaInvalid: AriaAttributes["aria-invalid"],
): boolean {
  return Boolean(error) || ariaInvalid === true || ariaInvalid === "true";
}
