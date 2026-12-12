import { useEffect, useState, type RefObject } from "react";

/**
 * Moves the focus into a field as it mounts: the first field of a sheet, so
 * the header's Close does not take it. A field's effect runs before the
 * sheet's focus trap, which then leaves the focus where it is.
 */
export function useFocusOnMount(
  ref: RefObject<HTMLElement>,
  enabled: boolean | undefined,
): void {
  // Read once: a field that mounts unfocused is not pulled to later.
  const [focus] = useState(enabled);
  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus, ref]);
}
