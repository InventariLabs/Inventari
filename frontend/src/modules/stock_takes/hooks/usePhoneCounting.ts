import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

/** The row of a counted record, on either width. */
const rowOf = (itemId: string) =>
  document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(itemId)}"]`);

/**
 * Put the cursor in a row's box and bring the row clear of the keyboard and
 * the bar at the bottom. The phone's open camera covers the page, so nothing
 * under it takes the focus.
 */
function countIn(itemId: string) {
  if (document.querySelector("[data-scanner-screen]")) return;
  const row = rowOf(itemId);
  row?.querySelector<HTMLElement>('input[inputmode="decimal"]')?.focus();
  row?.scrollIntoView({ block: "nearest" });
}

interface Options {
  /** Whether the screen is drawn for a phone and the count is open. */
  enabled: boolean;
  /** The rows on screen, in the order they are walked. */
  visibleIds: string[];
  /** A row nobody has counted: no number saved and none in its box. */
  isUncounted: (itemId: string) => boolean;
  /** A row whose box holds what the server does not know yet. */
  isUnsaved: (itemId: string) => boolean;
  /** Start saving a row; false when it is refused before it is sent. */
  onSave: (itemId: string) => boolean;
}

/**
 * Which row of a phone's count is open: one, with its box, its buttons and
 * its note; the rest are lines to walk.
 *
 * Saving moves on at once instead of waiting for the server. A phone keeps
 * its keyboard only when the next box takes the focus inside the tap itself,
 * and a save made offline is answered when the network is back. A save the
 * server refuses says so on its closed row, and the finish waits for it.
 */
export function usePhoneCounting({
  enabled,
  visibleIds,
  isUncounted,
  isUnsaved,
  onSave,
}: Options) {
  // `undefined` until the rows are there to choose from.
  const [openId, setOpenId] = useState<string | null | undefined>();
  if (enabled && openId === undefined && visibleIds.length > 0) {
    // What a reload brought back unsaved comes before what is left to count.
    setOpenId(
      visibleIds.find(isUnsaved) ?? visibleIds.find(isUncounted) ?? null,
    );
  }

  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current || openId === undefined) return;
    arrived.current = true;
    if (openId) countIn(openId);
  }, [openId]);

  const show = (itemId: string | null, focus: boolean) => {
    // The box being left saves as it loses the focus. A box that is taken off
    // the screen first never hears of it.
    const { activeElement } = document;
    if (
      !(itemId && focus) &&
      activeElement instanceof HTMLElement &&
      activeElement.closest("[data-item-id]")
    ) {
      activeElement.blur();
    }
    // The next box has to exist while the tap is still being handled.
    flushSync(() => setOpenId(itemId));
    if (itemId && focus) countIn(itemId);
  };

  return {
    openId: openId ?? null,
    /** Open a row; with the cursor in its box when it is there to count. */
    open: show,
    /** A tap on a row's name. */
    onToggle: (itemId: string) => {
      if (openId === itemId) show(null, false);
      else show(itemId, isUncounted(itemId));
    },
    /** Save, close the row and go on to the next one nobody has counted. */
    onSaveAndNext: (itemId: string) => {
      if (!onSave(itemId)) return;
      const at = visibleIds.indexOf(itemId);
      const next = [
        ...visibleIds.slice(at + 1),
        ...visibleIds.slice(0, Math.max(at, 0)),
      ].find(isUncounted);
      show(next ?? null, next !== undefined);
    },
  };
}

export type PhoneCounting = ReturnType<typeof usePhoneCounting>;
