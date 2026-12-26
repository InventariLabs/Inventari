import { useLayoutEffect, useRef } from "react";
import type { ShoppingListWithItems } from "../types/shopping";

export const tickId = (itemId: string) => `shopping-tick-${itemId}`;

/**
 * A ticked line is drawn anew among the other group, which drops the focus a
 * keyboard had on its tick. Call the returned function as the tick is
 * pressed, and the tick takes the focus back once the line has moved.
 * A pointer is left alone: focusing the moved line would scroll the list
 * from under the finger.
 */
export function useTickFocus(list: ShoppingListWithItems | undefined) {
  const pressed = useRef<{ id: string; bought: boolean } | null>(null);

  useLayoutEffect(() => {
    const was = pressed.current;
    if (!was) return;
    const line = list?.items?.find((item) => item.id === was.id);
    if (line?.is_purchased === was.bought) return;
    pressed.current = null;
    // Focus the reader has since put elsewhere stays where it is.
    if (document.activeElement === document.body) {
      document.getElementById(tickId(was.id))?.focus();
    }
  }, [list]);

  return (id: string, bought: boolean) => {
    const tick = document.getElementById(tickId(id));
    if (tick?.matches(":focus-visible")) pressed.current = { id, bought };
  };
}
