import { useEffect, useState } from "react";
import { PHONE_QUERY } from "@/components/ui/ActionBar";
import { useMediaQuery } from "@/hooks/useMediaQuery";

/** Input types that hold nothing a rebuilt field would lose. */
const NOTHING_TYPED = new Set([
  "button",
  "checkbox",
  "radio",
  "submit",
  "file",
]);

/** Whether a dialog is open or something is being typed. */
function midTask(): boolean {
  if (document.querySelector('[aria-modal="true"]')) return true;
  const focused = document.activeElement;
  if (focused instanceof HTMLTextAreaElement) return true;
  return (
    focused instanceof HTMLInputElement && !NOTHING_TYPED.has(focused.type)
  );
}

/**
 * Whether a record's screen is drawn as a phone draws it: its rows and frames
 * rather than cards and tables. The two are different trees, so a change of
 * width — a phone turned on its side — would close an open dialog and drop
 * what was being typed. The screen keeps its shape until the reader is done.
 */
export function useRecordOnPhone(): boolean {
  const phone = useMediaQuery(PHONE_QUERY);
  const [shown, setShown] = useState(phone);

  useEffect(() => {
    if (shown === phone) return;
    let later: number | undefined;
    const settle = () => {
      if (!midTask()) setShown(phone);
    };
    // Focus has left one field and may not have reached the next yet.
    const settleSoon = () => {
      window.clearTimeout(later);
      later = window.setTimeout(settle);
    };
    const dialogs = new MutationObserver(settle);
    dialogs.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("focusout", settleSoon);
    settle();
    return () => {
      window.clearTimeout(later);
      dialogs.disconnect();
      document.removeEventListener("focusout", settleSoon);
    };
  }, [phone, shown]);

  return shown;
}
