import { useEffect, useId, useRef } from "react";
import { useFormGuardStore } from "@/store/formGuardStore";

let dirtyForms = 0;

/**
 * Whether any mounted form holds unsaved work. Counted per form, because the
 * store names one, and a clean sheet opened over a filled page takes its place.
 */
export function hasUnsavedWork(): boolean {
  return dirtyForms > 0;
}

/**
 * Registers the form with the navigation gate while dirty (and clears its own
 * registration once clean or unmounted), and makes the browser ask on reload, pull-to-refresh or tab close.
 * `label` is already localized. `settle`, for a form that saves on blur, waits
 * for saves in flight and answers whether anything is still unsaved.
 */
export function useFormGuard(
  isDirty: boolean,
  label: string,
  settle?: () => Promise<boolean>,
): void {
  const setDirtyForm = useFormGuardStore((s) => s.setDirtyForm);
  const owner = useId();
  const settleRef = useRef(settle);
  useEffect(() => {
    settleRef.current = settle;
  });
  const settles = settle !== undefined;
  useEffect(() => {
    if (!isDirty) return;
    setDirtyForm(
      label,
      settles ? () => settleRef.current?.() ?? Promise.resolve(true) : null,
      owner,
    );
    return () => setDirtyForm(null, null, owner);
  }, [isDirty, label, settles, owner, setDirtyForm]);

  useEffect(() => {
    if (!isDirty) return;
    const askBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Older engines show the prompt only when a value is set.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", askBeforeUnload);
    dirtyForms += 1;
    return () => {
      dirtyForms -= 1;
      window.removeEventListener("beforeunload", askBeforeUnload);
    };
  }, [isDirty]);
}
