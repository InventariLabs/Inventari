import { create } from "zustand";

/**
 * Which form is holding unsaved work, by its reader-facing name, already
 * localized. A sheet can be dirty over a dirty page, so each form holds a claim
 * of its own; the newest one is named.
 *
 * The navigation gate reads it before it lets a link through. So does the end
 * of a session, to say that the work was not kept: the sign-in that follows
 * drops what the form holds.
 *
 * Registration is opt-in (`useFormGuard(isDirty, label)`), because only the
 * form knows whether it is dirty. Register where a stray click costs real work:
 * a dozen fields typed by hand, a stock take mid-count. A form that is cheap to
 * fill again (an import dialog, a filter panel) stays out, or the question
 * teaches the reader to click through it. A long form in a dialog registers
 * too: the command palette opens over it and navigates through the gate.
 * `src/test/form-guard-coverage.test.ts` fails on a multi-field form that
 * neither registers nor states its reason there.
 */
interface FormClaim {
  owner: string;
  label: string;
  settle: (() => Promise<boolean>) | null;
}

interface FormGuardState {
  claims: FormClaim[];
  dirtyForm: string | null;
  /**
   * For a form that saves a field as the reader leaves it: the click on an exit
   * takes the focus away, so that save is still on its way when the gate reads
   * the store. Resolves true when work is still unsaved once it has answered.
   */
  settleDirtyForm: (() => Promise<boolean>) | null;
  setDirtyForm: (
    label: string | null,
    settle?: (() => Promise<boolean>) | null,
    /** Which form speaks; it sets and clears only its own claim. */
    owner?: string,
  ) => void;
}

/** One form with nothing to wait for is unsaved whatever the others answer. */
function settleAll(claims: FormClaim[]): (() => Promise<boolean>) | null {
  const settles = claims.flatMap(({ settle }) => settle ?? []);
  if (settles.length === 0 || settles.length < claims.length) return null;
  return async () =>
    (await Promise.all(settles.map((settle) => settle()))).some(Boolean);
}

export const useFormGuardStore = create<FormGuardState>((set) => ({
  claims: [],
  dirtyForm: null,
  settleDirtyForm: null,
  setDirtyForm: (label, settle = null, owner = "") =>
    set((state) => {
      const claims = state.claims.filter((claim) => claim.owner !== owner);
      if (label !== null) claims.push({ owner, label, settle });
      return {
        claims,
        dirtyForm: claims.at(-1)?.label ?? null,
        settleDirtyForm: settleAll(claims),
      };
    }),
}));
