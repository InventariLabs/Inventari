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
/** A notification squeezed for room keeps one line of its text. */
const MIN_HEIGHT = 58;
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

const textOf = (toast: HTMLElement) =>
  toast.querySelector<HTMLElement>("[data-content]");

/** A notification's height with none of its text cut off by a limit. */
function wholeHeight(toast: HTMLElement) {
  const text = textOf(toast);
  const hidden = text ? text.scrollHeight - text.clientHeight : 0;
  return Math.max(openedHeight(toast), toast.offsetHeight + hidden);
}

const keepFromSonner = (event: Event) => event.stopPropagation();

/** Cuts every notification to `height`, its text scrolling; none lifts that. */
function limit(toasts: HTMLElement[], height?: number) {
  for (const toast of toasts) {
    // Behind the front one a notification takes the stack's height and hides
    // its text, so its box is cut. Elsewhere its height follows its text.
    const behind =
      toast.dataset.front !== "true" && toast.dataset.expanded !== "true";
    toast.toggleAttribute("data-cramped", height !== undefined);
    toast.style.maxHeight = behind && height !== undefined ? `${height}px` : "";
    const text = textOf(toast);
    if (!text) continue;
    const cut = behind ? undefined : height;
    // Besides the text: padding, and an action dropped onto its own row.
    text.style.maxHeight =
      cut === undefined
        ? ""
        : `${cut - (toast.offsetHeight - text.offsetHeight)}px`;
    // A finger scrolling the text is no swipe: sonner never hears the scroll
    // end, and would leave the notification dragged aside.
    text.onpointerdown = cut === undefined ? null : keepFromSonner;
  }
}

/**
 * The stretches above `lowest` that none of `boxes` (given lowest first) stands
 * in, lowest first: how tall each is and where its bottom edge is.
 */
function freeSpaces(boxes: DOMRect[], lowest: number) {
  const spaces = [];
  let bottom = lowest;
  for (const box of boxes) {
    if (box.top >= bottom) continue;
    if (box.bottom < bottom)
      spaces.push({ bottom, height: bottom - box.bottom });
    bottom = box.top - GAP;
  }
  spaces.push({ bottom, height: bottom });
  return spaces;
}

/** Measures from the screen as it is and moves the toaster's bottom edge. */
function standClear(toasts: HTMLElement[]) {
  const front = toasts.find((toast) => toast.dataset.front === "true");
  if (!front) return;
  // What a stacked notification takes besides the front one's own height.
  const around = STACK_GAP * (toasts.length - 1) + CLOSE_OVERHANG;
  const closed = wholeHeight(front) + around;
  // A touch or a pointer opens the stack upwards. The room for that is taken
  // at once: a stack that moved as it opened would leave the pointer.
  const opened = toasts.reduce(
    (sum, toast) => (toast === front ? sum : sum + openedHeight(toast)),
    closed,
  );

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
  // A short window may have no room for the opened stack, or for any: then
  // the notification is cut to the tallest stretch rather than cover what is
  // kept clear.
  const spaces = freeSpaces(boxes, lowest);
  const roomFor = (height: number) =>
    spaces.find((space) => space.height >= height);
  const room = roomFor(opened) ?? roomFor(closed);
  const space =
    room ??
    spaces.reduce((best, next) => (next.height > best.height ? next : best));
  const cut = room ? undefined : Math.max(space.height - around, MIN_HEIGHT);
  limit(toasts, cut);
  const edge = Math.max(space.bottom, cut === undefined ? 0 : cut + around);

  document.documentElement.style.setProperty(
    "--toast-bottom",
    `${Math.ceil(window.innerHeight - edge)}px`,
  );
}

const visibleToasts = () => [
  ...document.querySelectorAll<HTMLElement>(
    "[data-sonner-toast][data-visible='true']",
  ),
];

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
      const modal = document.querySelector(MODAL) !== null;
      setDialogOpen(modal);
      // At the top of a dialog there is nothing to squeeze between.
      if (modal) limit(visibleToasts());
      else standClear(visibleToasts());
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => {
      cancelAnimationFrame(frame);
      limit(visibleToasts());
    };
  }, [following]);

  return { isPhone, dialogOpen };
}
