/**
 * Whether the clipboard took the text, and when it did not, why.
 *
 * Outside a secure context (the usual self-hosted install, over `http://` on a
 * local address) `navigator.clipboard` does not exist. Inside one the call can
 * still refuse: the permission is denied, or the document has lost focus.
 */
export type CopyOutcome = "copied" | "no-clipboard" | "error";

export async function copyText(text: string): Promise<CopyOutcome> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return "no-clipboard";
  }
  try {
    await navigator.clipboard.writeText(text);
    return "copied";
  } catch {
    return "error";
  }
}

/** The text a refused copy asks the reader to carry by hand, and the words around it. */
export interface ManualCopy {
  text: string;
  message: string;
}

let pending: ManualCopy | null = null;
const listeners = new Set<() => void>();

const publish = (next: ManualCopy | null) => {
  pending = next;
  listeners.forEach((listener) => listener());
};

/** The refused copy the screen is showing, for `ManualCopyHost`. */
export const manualCopyStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  get: () => pending,
  dismiss: () => publish(null),
};

/**
 * Copy, and when the clipboard is missing or refuses, show the text where it
 * can be selected by hand: `ManualCopyHost`, mounted once at the root, shows it
 * under `message`. The text itself, because most copy buttons sit beside a value
 * the screen does not show in full (an invitation link, an id, an export).
 *
 * `message` is already translated; the sentence is shared, in `common`. Returns
 * whether the text was copied, so the caller can show its own success notice.
 */
export async function copyTextOrExplain(
  text: string,
  message: string,
): Promise<boolean> {
  const outcome = await copyText(text);
  if (outcome !== "copied") {
    publish({ text, message });
    return false;
  }
  return true;
}
