const FOCUSABLE =
  'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Focuses and scrolls to the first field with an error, so a refused submit shows even
 * below the fold. Fields mark their wrapper with `data-field-key`; the first in reading
 * order among `keys` wins.
 */
export function focusFirstInvalidField(
  keys: Iterable<string>,
  root: ParentNode = document,
): boolean {
  const invalid = new Set(keys);
  for (const wrapper of root.querySelectorAll<HTMLElement>(
    "[data-field-key]",
  )) {
    if (!invalid.has(wrapper.dataset.fieldKey ?? "")) continue;
    const target = wrapper.querySelector<HTMLElement>(FOCUSABLE);
    if (!target) continue;
    target.focus();
    target.scrollIntoView?.({ block: "center" });
    return true;
  }
  return false;
}
