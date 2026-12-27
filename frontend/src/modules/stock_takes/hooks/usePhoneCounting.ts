import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

/** The row of a counted record, on either width. */
const rowOf = (itemId: string) =>
  document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(itemId)}"]`);

/**
 * Focus a row's box clear of the keyboard and bottom bar, unless the camera
 * covers the page.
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
 * Which phone row is open. Saving moves on without waiting: the keyboard stays
 * only if the next box is focused within the tap, and offline saves answer
 * later. A refused save shows on its row, and finishing waits for it.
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
    // The box being left saves on blur, which never fires if it is removed first.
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
