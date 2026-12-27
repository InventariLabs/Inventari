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

/**
 * On a form's root while it holds input a rebuild would lose:
 * `data-holds-input={dirty || undefined}`.
 */
const HOLDS_INPUT = "data-holds-input";

/** Whether a dialog is open, a form holds input or something is being typed. */
function midTask(): boolean {
  if (document.querySelector(`[aria-modal="true"], [${HOLDS_INPUT}]`)) {
    return true;
  }
  const focused = document.activeElement;
  if (focused instanceof HTMLTextAreaElement) return true;
  return (
    focused instanceof HTMLInputElement && !NOTHING_TYPED.has(focused.type)
  );
}

/**
 * Whether a record screen uses the phone layout. The layouts are different trees,
 * so a width change (turning a phone) would close a dialog and drop input; the
 * shape is held while a dialog is open, a text field is focused or a form marks
 * itself `data-holds-input`.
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
    const changes = new MutationObserver(settle);
    changes.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: [HOLDS_INPUT],
    });
    document.addEventListener("focusout", settleSoon);
    settle();
    return () => {
      window.clearTimeout(later);
      changes.disconnect();
      document.removeEventListener("focusout", settleSoon);
    };
  }, [phone, shown]);

  return shown;
}
