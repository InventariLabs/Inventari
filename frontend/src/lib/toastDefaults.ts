import { toast } from "sonner";

/**
 * How long a message stays on screen, by what it costs the reader to lose it.
 *
 * Sonner's default is four seconds for everything, and it pauses the countdown
 * on hover and on focus, neither of which a phone has. Errors and warnings are
 * long sentences (cause and way out) that must be read before they go, so they
 * get a duration matched to their length; an acknowledgement keeps the four
 * seconds.
 */
export const SUCCESS_TOAST_DURATION_MS = 4000;

/**
 * A success that carries an undo action is not an acknowledgement: the reader
 * has to notice it, decide and reach the button, and a phone cannot pause the
 * countdown the way a pointer can.
 */
export const UNDO_TOAST_DURATION_MS = 10000;

/** The floor for a message that asks for something, however short it is. */
const READING_TOAST_MINIMUM_MS = 6000;

/** Roughly 14 characters a second — a stressed reader, not a speed reader. */
const MS_PER_CHARACTER = 70;

/** Past this a toast has stopped being a toast; the close button takes over. */
const READING_TOAST_MAXIMUM_MS = 20000;

export function readingToastDuration(message: unknown): number {
  const length = typeof message === "string" ? message.length : 0;
  return Math.min(
    READING_TOAST_MAXIMUM_MS,
    Math.max(READING_TOAST_MINIMUM_MS, length * MS_PER_CHARACTER),
  );
}

let installed = false;

/**
 * Give every error and warning a duration matched to its length, once,
 * centrally: sonner has a duration per toast and a default per `<Toaster>`,
 * and none per type.
 *
 * `success` keeps the four seconds unless it carries an action: a way back
 * needs time to be used. `loading` is left alone, because it stays until it is
 * replaced. A caller that names its own duration keeps it.
 */
export function installToastDefaults(): void {
  if (installed) return;
  installed = true;

  for (const type of ["error", "warning"] as const) {
    const raise = toast[type];
    toast[type] = ((message, data) =>
      raise(message, {
        duration: readingToastDuration(message),
        ...data,
      })) as typeof toast.error;
  }

  const acknowledge = toast.success;
  toast.success = ((message, data) =>
    acknowledge(
      message,
      data?.action ? { duration: UNDO_TOAST_DURATION_MS, ...data } : data,
    )) as typeof toast.success;
}
