import { create } from "zustand";

/**
 * Which form is holding unsaved work, by its reader-facing name.
 *
 * One slot, not a registry: the app shows one page at a time, so at most one
 * form can be holding work. The navigation gate reads this before it lets a
 * link through: a click on a module tab asks before it discards the filled
 * fields of a long form.
 *
 * Two readers: the navigation gate, and the end of a session — the API client
 * words a read's sentence by it and the shell says the work was not kept,
 * because the sign-in that follows drops what the form holds.
 *
 * The label travels already localized — the store is not a translator.
 *
 * A form that saves a field as the reader leaves it also registers
 * `settleDirtyForm`: the click on an exit is what takes the focus away, so at
 * that moment the save it started has not answered yet. The gate waits for it
 * and asks only when work is still unsaved afterwards.
 *
 * Why registration is opt-in — the recorded decision: knowing whether a form
 * is dirty is the form's own knowledge, and there is no shared draft state a
 * gate could read. What registers is the surface where a stray click costs
 * real work — a dozen fields typed by hand into the page: the equipment add
 * form, the product add form, the approval path form, and a stock take
 * mid-count, rows of numbers no single save button commits. Forms the app
 * rebuilds cheaply (an import dialog, a filter panel) deliberately stay out
 * — asking there would teach the reader to click through the question.
 * A dialog is no reason to stay out: its tabs and links are out of reach,
 * but the command palette opens over it and navigates through the gate, so
 * a long form in a dialog is asked like any other.
 *
 * A new long-lived form registers with one line, `useFormGuard(isDirty,
 * label)`. The survey in `src/test/form-guard-coverage.test.ts` is what
 * keeps the class from eroding: a multi-field form that neither registers
 * nor carries a reason there fails.
 */
interface FormGuardState {
  dirtyForm: string | null;
  /** Resolves true when the form still holds unsaved work once the saves
   * already on their way have answered. */
  settleDirtyForm: (() => Promise<boolean>) | null;
  setDirtyForm: (
    label: string | null,
    settle?: (() => Promise<boolean>) | null,
  ) => void;
}

export const useFormGuardStore = create<FormGuardState>((set) => ({
  dirtyForm: null,
  settleDirtyForm: null,
  setDirtyForm: (label, settle = null) =>
    set({ dirtyForm: label, settleDirtyForm: settle }),
}));
