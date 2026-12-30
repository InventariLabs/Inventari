import { create } from "zustand";

/** Resolves true when work is still unsaved once the saves in flight answer. */
type Settle = () => Promise<boolean>;

/** One form's unsaved work, under the form that registered it. */
interface DirtyClaim {
  owner: string;
  label: string;
  settle: Settle | null;
}

/**
 * Which forms are holding unsaved work, by their reader-facing names, already
 * localized. A sheet opens over a page, so each form holds a claim of its own:
 * the app is dirty while any of them is, and a form clears only its own.
 *
 * The navigation gate reads it before it lets a link through. So does the end
 * of a session, to say that the work was not kept: the sign-in that follows
 * drops what the forms hold.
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
interface FormGuardState {
  claims: DirtyClaim[];
  /** The form the question names; null while nothing is unsaved. */
  dirtyForm: string | null;
  /**
   * For forms that save a field as the reader leaves it: the click on an exit
   * takes the focus away, so that save is still on its way when the gate reads
   * the store. Null when some form is unsaved whatever the saves answer.
   */
  settleDirtyForm: Settle | null;
  /** Registers `owner`'s unsaved work, or clears it with a null `label`. */
  setDirtyForm: (
    label: string | null,
    settle?: Settle | null,
    owner?: string,
  ) => void;
}

/** What the gate reads, from every registration. */
function gateFor(
  claims: DirtyClaim[],
): Pick<FormGuardState, "dirtyForm" | "settleDirtyForm"> {
  const certain = claims.filter((claim) => !claim.settle).at(-1);
  const last = claims.at(-1);
  if (certain || !last) {
    return { dirtyForm: certain?.label ?? null, settleDirtyForm: null };
  }
  return {
    dirtyForm: last.label,
    settleDirtyForm: async () =>
      (await Promise.all(claims.map((claim) => claim.settle?.()))).some(
        Boolean,
      ),
  };
}

export const useFormGuardStore = create<FormGuardState>((set) => ({
  claims: [],
  dirtyForm: null,
  settleDirtyForm: null,
  setDirtyForm: (label, settle = null, owner = "") =>
    set((state) => {
      const others = state.claims.filter((claim) => claim.owner !== owner);
      const claims =
        label === null ? others : [...others, { owner, label, settle }];
      return { claims, ...gateFor(claims) };
    }),
}));
