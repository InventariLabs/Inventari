import { useEffect, useState, type RefObject } from "react";

/**
 * Focuses a sheet's first field on mount, so Close does not get it: this effect
 * runs before the focus trap's, which then leaves focus there.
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
