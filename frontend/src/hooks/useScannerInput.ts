import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { scannedCode } from "@/lib/scan/scannedCode";
import { GS1_SEPARATOR, isSeparatorKey } from "@/lib/scan/separatorKey";

/** A field a hardware scanner may type into: the hook takes scans there too. */
export const SCANNER_INPUT_ATTRIBUTE = "data-scanner-input";

/**
 * A field holding only a code: a burst hands over its whole value, since a typed
 * code with one pause leaves only its end in the burst. Without it the burst is
 * the code.
 */
export const SCANNER_WHOLE_ATTRIBUTE = "data-scanner-whole";

/**
 * A typed number field (a quantity) that may have focus during a scan: the scan
 * is taken and the field restored. On a wrapper, covers every input, textarea and
 * select inside.
 */
export const SCANNER_KEEP_ATTRIBUTE = "data-scanner-keep";

/** A scanner sends a key every few ms; a person, rarely faster than this. */
const MAX_KEY_GAP_MS = 50;
/**
 * A burst this long at typing speed is a scan; a shorter one (shelf code "A")
 * only if every key is under `SHORT_CODE_KEY_GAP_MS`, so a digit and Enter typed
 * quickly stay the person's.
 */
const MIN_CODE_LENGTH = 4;
const SHORT_CODE_KEY_GAP_MS = 30;
const TERMINATORS = new Set(["Enter", "Tab"]);
/** Keys that type nothing and still do not end a burst. */
const BURST_KEYS = new Set(["Unidentified", "Shift", "Control"]);
/** A scanner's double read: the same code again within this window. */
const REPEAT_WINDOW_MS = 300;

interface Options {
  /** Listen only while true — e.g. while a session is open. */
  enabled?: boolean;
}

function isEditable(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  );
}

function optedIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.hasAttribute(SCANNER_INPUT_ATTRIBUTE) ||
    keepsValue(target) ||
    (target instanceof HTMLSelectElement && inKeptBlock(target))
  );
}

type TextField = HTMLInputElement | HTMLTextAreaElement;

function keepsValue(target: EventTarget | null): target is TextField {
  return (
    (target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement) &&
    inKeptBlock(target)
  );
}

function inKeptBlock(target: HTMLElement): boolean {
  return target.closest(`[${SCANNER_KEEP_ATTRIBUTE}]`) !== null;
}

/** In a `SCANNER_WHOLE_ATTRIBUTE` field the whole value is the code. */
function wholeCode(target: EventTarget | null, burst: string): string {
  if (!(target instanceof HTMLInputElement)) return burst;
  if (!target.hasAttribute(SCANNER_WHOLE_ATTRIBUTE)) return burst;
  const held = target.value;
  return held.length > burst.length && held.endsWith(burst) ? held : burst;
}

/** The character a key press adds to a burst; null when it types none. */
function burstCharacter(event: KeyboardEvent): string | null {
  if (isSeparatorKey(event)) {
    // The browser must not act on the shortcut the separator looks like.
    event.preventDefault();
    return GS1_SEPARATOR;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  return event.key.length === 1 ? event.key : null;
}

/** Put `value` back the way a person's edit would: React hears it too. */
function restoreValue(field: TextField, value: string) {
  if (field.value === value) return;
  const prototype =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  setter?.call(field, value);
  // Sync, so a handler that reads the field's state next sees it restored.
  flushSync(() => {
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/**
 * Page-wide keyboard-wedge (USB/Bluetooth) scanner: a burst of keys closed by
 * Enter or Tab is a scan when it has 4+ characters under 50 ms apart, or any
 * length with every gap under 30 ms. `onScan` gets the code once and the
 * terminator is swallowed.
 * - Keys in editable fields are the field's unless it has
 *   `SCANNER_INPUT_ATTRIBUTE`; there Android scanning keyboards' single text
 *   insertion plus Enter (even one letter) counts too.
 * - A `SCANNER_KEEP_ATTRIBUTE` field also gets its earlier value back.
 * - The same code within 300 ms is swallowed, not re-emitted.
 * - A GS1 separator (Ctrl+]) stays in the code.
 */
export function useScannerInput(
  onScan: (code: string) => void,
  { enabled = true }: Options = {},
) {
  // The latest handler, without re-subscribing on every render.
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;
    let buffer = "";
    let lastAt = 0;
    // The longest pause between two keys of the burst so far.
    let slowestGap = 0;
    // The last key named none: what is inserted next is the IME's text.
    let imeKey = false;
    let lastCode = "";
    let lastEmittedAt = 0;
    // What a keep field held before the burst began.
    let valueBefore: string | null = null;
    let lastTarget: EventTarget | null = null;

    const reset = () => {
      buffer = "";
      lastAt = 0;
      slowestGap = 0;
      valueBefore = null;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (isEditable(target) && !optedIn(target)) {
        reset();
        return;
      }
      // A burst is one run of keys to one field: keys a person typed into
      // the quantity are not the start of the code that follows in another.
      if (target !== lastTarget) reset();
      lastTarget = target;
      // When the key was pressed: a busy page takes queued keys late, and a
      // slow render between two would cut the burst by the time of handling.
      const now = event.timeStamp;
      const fresh = lastAt !== 0 && now - lastAt < MAX_KEY_GAP_MS;
      imeKey = event.key === "Unidentified";

      // With Ctrl or Cmd, Enter is a shortcut of the screen, never a reader's.
      const shortcut = event.ctrlKey || event.metaKey;
      if (TERMINATORS.has(event.key) && !shortcut) {
        const scannerPace =
          Math.max(slowestGap, now - lastAt) < SHORT_CODE_KEY_GAP_MS;
        if (
          fresh &&
          buffer.length > 0 &&
          (buffer.length >= MIN_CODE_LENGTH || scannerPace)
        ) {
          event.preventDefault();
          event.stopPropagation();
          const code = wholeCode(target, buffer);
          if (keepsValue(target) && valueBefore !== null) {
            restoreValue(target, valueBefore);
          }
          reset();
          if (code === lastCode && now - lastEmittedAt < REPEAT_WINDOW_MS) {
            return;
          }
          lastCode = code;
          lastEmittedAt = now;
          // A QR's whole address is the code it carries.
          onScanRef.current(scannedCode(code));
          return;
        }
        reset();
        return;
      }
      const typed = burstCharacter(event);
      if (typed === null) {
        // Keep the burst through IME keydowns (229, "Unidentified", their
        // insertion follows), Shift for capitals and Control for separators;
        // other keys end it.
        if (!BURST_KEYS.has(event.key)) reset();
        return;
      }
      if (!fresh) valueBefore = keepsValue(target) ? target.value : null;
      slowestGap = fresh ? Math.max(slowestGap, now - lastAt) : 0;
      buffer = fresh ? buffer + typed : typed;
      lastAt = now;
    };

    const handleBeforeInput = (event: Event) => {
      if (!optedIn(event.target)) return;
      const { data, inputType } = event as InputEvent;
      if (
        (inputType === "insertText" || inputType === "insertReplacementText") &&
        data &&
        // A key typed here was taken on its keydown; a single character is
        // an insertion of its own only after an IME keydown.
        (data.length > 1 || imeKey)
      ) {
        buffer = data;
        lastAt = event.timeStamp;
        slowestGap = 0;
        // The terminator that follows belongs to this field's scan.
        lastTarget = event.target;
        const field = event.target;
        valueBefore = keepsValue(field) ? field.value : null;
      }
    };

    // Capture, so the scan is taken before the field or the form sees the
    // terminator.
    document.addEventListener("keydown", handleKeyDown, true);
    document.addEventListener("beforeinput", handleBeforeInput, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      document.removeEventListener("beforeinput", handleBeforeInput, true);
    };
  }, [enabled]);
}
