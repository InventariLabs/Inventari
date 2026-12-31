/**
 * The open sheets and form layers in opening order, deciding who owns an Escape
 * press: one press, one layer, the highest one.
 *
 * A `Sheet` over a Radix dialog closes from its own `document` listener, but
 * Radix's capture listener is registered first and would dismiss the dialog too.
 * The dialog asks {@link isSheetOnTop} in `onEscapeKeyDown` and, by preventing
 * the event, stands down.
 *
 * Of two sheets, only the topmost acts ({@link OverlaySheetHandle.isTopmost}).
 * A form in a `ModalShell` or Radix dialog is a layer too
 * ({@link registerFormLayer}): a sheet under it stands idle.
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
 * Call when a sheet opens, and `release` when it closes. `panel` is where focus
 * can land if its source element is gone ({@link getTopmostOverlaySheetPanel}).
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
 * Marks the highest layer as asking before it discards typed work, so nobody asks
 * for it. Call while its form is dirty; call the result once clean.
 */
export function markTopmostLayerAsks(): () => void {
  const layer = openLayers[openLayers.length - 1];
  if (!layer) return () => {};
  layer.asks += 1;
  return () => {
    layer.asks -= 1;
  };
}

/** A dialog opened over a form keeps its own Escape, even if the form came from a sheet. */
export function isSheetOnTop(): boolean {
  return openLayers[openLayers.length - 1]?.kind === "sheet";
}

/**
 * The panel of the highest open sheet, where focus falls back when the element it
 * came from closed meanwhile (`tabIndex={-1}` lets it take focus).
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
 * Where focus goes when `panel` closes and its source is gone: a menu item that
 * opened the sheet unmounts first, so the menu passes its own trigger.
 */
export function setSheetFocusReturn(panel: HTMLElement, target: HTMLElement) {
  focusReturns.set(panel, target);
}

export function getSheetFocusReturn(panel: HTMLElement): HTMLElement | null {
  const target = focusReturns.get(panel);
  return target?.isConnected ? target : null;
}

/**
 * Whether a Radix popper (popover, combobox, select) is open; Radix closes it, so
 * the sheet must not close on the same Escape. Read from the DOM, as nothing here
 * is told when Radix opens one.
 */
export function hasPopperLayerOpen(): boolean {
  return document.querySelector("[data-radix-popper-content-wrapper]") !== null;
}

/**
 * Whether the product picker's list is open. It closes from its input's key
 * handler, after the sheet's capture listener, so the sheet must stand down. Its
 * empty panel has no `listbox` role, hence the `data-line-item-dropdown` marker
 * too. A list inside a dialog of its own (`SearchableCombobox`) closes with that
 * dialog, which is the sheet itself on a phone, so it does not count.
 */
export function hasListboxOpen(): boolean {
  return (
    document.querySelector('[role="listbox"]:not([data-dialog-list])') !==
      null || document.querySelector("[data-line-item-dropdown]") !== null
  );
}

/**
 * Whether a `ConfirmDialog` (`role="alertdialog"`) is open: Radix dismisses it
 * first, so a sheet must not act on the same press. Never `dialog`: a sheet
 * opened from inside one must still close, and the dialog defers via
 * {@link isSheetOnTop}.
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
 * Whether a question, sheet or dialog is over the page, so document-wide input
 * such as a barcode reader is not meant for the page.
 */
export function hasModalLayerOpen(): boolean {
  return (
    hasAlertDialogOpen() ||
    document.querySelector('[aria-modal="true"]') !== null
  );
}
