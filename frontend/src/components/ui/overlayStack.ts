/**
 * The open sheets and full-screen forms, in the order they were opened.
 *
 * Two problems meet here, and both are about who owns an Escape press.
 *
 * A `Sheet` opened from inside a Radix dialog — the date picker below `sm:`,
 * for instance — closes itself on Escape from its own `document` listener.
 * Radix listens on `document` too, in the capture phase, and it registered
 * first, so one press dismissed the dialog underneath in the same keystroke
 * and took the half-filled form with it. Radix asks its `onEscapeKeyDown`
 * handler first and stands down when the event comes back prevented, so the
 * dialog only needs to know that a sheet is stacked above it —
 * {@link isSheetOnTop}.
 *
 * Facing the other way: two sheets, one over the other — the storage wizard
 * and the location list its first step opens. Both listen on `document`, and
 * a press must not close both: the list AND the wizard under it, which would
 * raise its "discard this draft?" question over a list that no longer exists. One
 * press belongs to one layer, the highest one, so every sheet registers here
 * and asks {@link OverlaySheetHandle.isTopmost} before it acts.
 *
 * A form standing in a `ModalShell` or a Radix dialog is a layer of the same
 * stack ({@link registerFormLayer}): a sheet it was opened over stands idle,
 * and the form answers the press itself.
 *
 * The phone's back button reads the same stack ({@link getTopmostLayer}).
 */

interface OpenLayer {
  kind: "sheet" | "form";
  /** The panel this layer renders, for focus fallbacks. */
  panel: HTMLElement | null;
  /** Closes the layer; absent where an accidental exit must not. */
  close?: () => void;
  /** Non-zero while the form in it puts its own question before closing. */
  asks: number;
}

const openLayers: OpenLayer[] = [];

function push(layer: OpenLayer): OverlaySheetHandle {
  openLayers.push(layer);
  let released = false;
  return {
    isTopmost: () => openLayers[openLayers.length - 1] === layer,
    release: () => {
      if (released) return;
      released = true;
      const index = openLayers.indexOf(layer);
      if (index !== -1) openLayers.splice(index, 1);
    },
  };
}

export interface OverlaySheetHandle {
  /** Whether this sheet is the highest layer open — the one Escape is for. */
  isTopmost: () => boolean;
  /** Call when the sheet closes. */
  release: () => void;
}

/**
 * Call when a sheet opens; call the returned handle's `release` when it
 * closes.
 *
 * `panel` is the sheet's own surface, so that focus has somewhere inside the
 * sheet to land when the element it came from is gone —
 * {@link getTopmostOverlaySheetPanel}.
 */
export function registerOverlaySheet(
  panel: HTMLElement | null = null,
  close?: () => void,
): OverlaySheetHandle {
  return push({ kind: "sheet", panel, close, asks: 0 });
}

/** Call when a full-screen form opens; call the result when it closes. */
export function registerFormLayer(
  panel: HTMLElement | null = null,
  close?: () => void,
): () => void {
  return push({ kind: "form", panel, close, asks: 0 }).release;
}

/** The highest sheet or form open, if any. */
export function getTopmostLayer(): Readonly<OpenLayer> | undefined {
  return openLayers[openLayers.length - 1];
}

/**
 * Says the highest layer asks before it throws typed work away, so nobody asks
 * on its behalf. Call while the form is dirty, which is while it is on top;
 * call the result once it is clean again.
 */
export function markTopmostLayerAsks(): () => void {
  const layer = openLayers[openLayers.length - 1];
  if (!layer) return () => {};
  layer.asks += 1;
  return () => {
    layer.asks -= 1;
  };
}

/**
 * Whether the highest layer is a sheet. A dialog opened over a form keeps its
 * own Escape, also when that form was opened from a sheet.
 */
export function isSheetOnTop(): boolean {
  return openLayers[openLayers.length - 1]?.kind === "sheet";
}

/**
 * The panel of the highest open sheet, for focus to fall back to.
 *
 * A question raised over a sheet — `ConfirmDialog` — returns focus to the
 * element it took it from; when that element closed in the meantime (a list
 * the reader picked in), the sheet it belongs to is the next best address.
 * The panel carries `tabIndex={-1}` so it can take the focus at all.
 */
export function getTopmostOverlaySheetPanel(): HTMLElement | null {
  for (let i = openLayers.length - 1; i >= 0; i -= 1) {
    const { panel } = openLayers[i];
    if (panel?.isConnected) return panel;
  }
  return null;
}

const focusReturns = new WeakMap<HTMLElement, HTMLElement>();

/**
 * Where focus goes when `panel` closes and the element it came from is gone.
 *
 * A menu item that opens a sheet is that element: it unmounts with the menu
 * before the sheet mounts, so the sheet finds nothing to save. The menu knows
 * its own trigger, and tells the sheet it opened.
 */
export function setSheetFocusReturn(panel: HTMLElement, target: HTMLElement) {
  focusReturns.set(panel, target);
}

export function getSheetFocusReturn(panel: HTMLElement): HTMLElement | null {
  const target = focusReturns.get(panel);
  return target?.isConnected ? target : null;
}

/**
 * Whether a Radix popper layer — a popover, a combobox, a select — is open.
 *
 * The mirror image of the stack above: there, a sheet stacked on a dialog;
 * here, a list opened from inside a sheet. Radix closes that list from its
 * own document listener, and the sheet must not close itself in the same
 * keystroke, so an Escape aimed at a unit list must not take the form with it.
 *
 * Read from the DOM rather than counted, because these layers are opened by
 * Radix itself and nothing in this codebase is told when they appear.
 */
export function hasPopperLayerOpen(): boolean {
  return document.querySelector("[data-radix-popper-content-wrapper]") !== null;
}

/**
 * Whether a suggestion list — the product picker of a line editor — is open.
 *
 * The same problem as {@link hasPopperLayerOpen}, for a list that is not
 * Radix's: the picker closes itself from its input's key handler, which runs
 * after the sheet's capture-phase listener, so the sheet closed — or asked its
 * discard question — on an Escape aimed at the list.
 *
 * The list carries `role="listbox"` only while it holds results, so that role
 * cannot be the only signal: the empty "No products found" panel carries no
 * listbox, and an Escape aimed at it must not reach the sheet while the panel
 * stayed open. The picker marks every open panel with
 * `data-line-item-dropdown`, which is what this reads alongside the role.
 */
export function hasListboxOpen(): boolean {
  return (
    document.querySelector('[role="listbox"]') !== null ||
    document.querySelector("[data-line-item-dropdown]") !== null
  );
}

/**
 * Whether a modal question — `ConfirmDialog`, which is Radix's
 * `role="alertdialog"` — is open over everything else.
 *
 * The other half of the same problem, facing the other way. Radix answers
 * Escape in the capture phase, so the question is already dismissed by the
 * time a sheet's own listener runs; what the sheet must not then do is act on
 * the same press — close itself, or ask its discard question a second time.
 *
 * `alertdialog` and never `dialog`: a sheet opened from *inside* a Radix
 * dialog — the date picker in a form — must still close on the key, and the
 * dialog underneath defers to it through {@link isSheetOnTop} instead.
 */
export function hasAlertDialogOpen(): boolean {
  return document.querySelector('[role="alertdialog"]') !== null;
}

/** Whether any sheet, dialog or question is on the screen. */
export function hasOverlayOpen(): boolean {
  return (
    document.querySelector('[role="dialog"], [role="alertdialog"]') !== null
  );
}

/**
 * Whether anything modal stands over the page: a question, a sheet or a
 * dialog. What the page hears from the whole document, such as a barcode
 * reader, is not meant for it meanwhile.
 */
export function hasModalLayerOpen(): boolean {
  return (
    hasAlertDialogOpen() ||
    document.querySelector('[aria-modal="true"]') !== null
  );
}
