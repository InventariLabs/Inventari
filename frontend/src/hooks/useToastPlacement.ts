import { useLayoutEffect, useState } from "react";
import { useSonner } from "sonner";
import { PHONE_QUERY } from "@/components/ui/ActionBar";
import { useMediaQuery } from "@/hooks/useMediaQuery";

/** Between a notification and what it stands above. */
const GAP = 8;
/** Sonner's gap between the notifications of an opened stack. */
const STACK_GAP = 14;
/** How far the close button hangs out over a notification's top edge. */
const CLOSE_OVERHANG = 13;
/** What a phone's notification never covers, besides the focused field. */
const KEPT_CLEAR = "[data-keep-clear], h1";
const TYPED_IN =
  "textarea, select, [contenteditable='true'], input:not([type='button'], [type='checkbox'], [type='radio'], [type='range'], [type='submit'])";
const MODAL = '[role="dialog"][aria-modal="true"]';

/** A notification's height in the opened stack; collapsed, sonner clips it. */
function openedHeight(toast: HTMLElement) {
  return (
    parseFloat(toast.style.getPropertyValue("--initial-height")) ||
    toast.offsetHeight
  );
}

/**
 * The lowest bottom edge, from the top of the window, at which `height` covers
 * none of `boxes` (given lowest first: moving up can only run into what stands
 * higher).
 */
function freeEdge(boxes: DOMRect[], lowest: number, height: number) {
  let edge = lowest;
  for (const box of boxes) {
    if (box.bottom > edge - height && box.top < edge) edge = box.top - GAP;
  }
  return edge;
}

/** Measures from the screen as it is and moves the toaster's bottom edge. */
function standClear() {
  const toasts = [
    ...document.querySelectorAll<HTMLElement>(
      "[data-sonner-toast][data-visible='true']",
    ),
  ];
  const front = toasts.find((toast) => toast.dataset.front === "true");
  if (!front) return;
  // A touch or a pointer opens the stack upwards. The room for that is taken
  // at once: a stack that moved as it opened would leave the pointer.
  const opened =
    toasts.reduce((sum, toast) => sum + openedHeight(toast), CLOSE_OVERHANG) +
    STACK_GAP * (toasts.length - 1);
  const closed =
    front.offsetHeight + STACK_GAP * (toasts.length - 1) + CLOSE_OVERHANG;

  const kept = [...document.querySelectorAll(KEPT_CLEAR)];
  const focused = document.activeElement;
  if (focused?.matches(TYPED_IN)) kept.push(focused);
  const boxes = kept
    .map((element) => element.getBoundingClientRect())
    .filter((rect) => rect.height > 0)
    .sort((a, b) => b.bottom - a.bottom);

  // The on-screen keyboard shrinks the visual viewport only: what is fixed to
  // the bottom of the page stays behind it.
  const viewport = window.visualViewport;
  const lowest =
    (viewport ? viewport.offsetTop + viewport.height : window.innerHeight) -
    GAP;
  // A short window may have no room for the opened stack anywhere.
  let height = opened;
  let edge = freeEdge(boxes, lowest, height);
  if (edge < height) {
    height = closed;
    edge = freeEdge(boxes, lowest, height);
  }

  document.documentElement.style.setProperty(
    "--toast-bottom",
    `${Math.ceil(window.innerHeight - Math.max(edge, height))}px`,
  );
}

/**
 * Where notifications stand. On a phone: at the bottom, above whatever carries
 * `data-keep-clear`, the page's title, the focused field and the keyboard; at
 * the top while a dialog is open, as a dialog's buttons are at the bottom.
 * Followed frame by frame, and only while a notification is up: bars appear,
 * scroll and resize without an event that covers them all.
 */
export function useToastPlacement() {
  const isPhone = useMediaQuery(PHONE_QUERY);
  const { toasts } = useSonner();
  const [dialogOpen, setDialogOpen] = useState(false);
  const following = isPhone && toasts.length > 0;

  useLayoutEffect(() => {
    if (!following) return;
    let frame = 0;
    const follow = () => {
      setDialogOpen(document.querySelector(MODAL) !== null);
      standClear();
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [following]);

  return { isPhone, dialogOpen };
}
