import { useCallback, useState } from "react";
import { isEditConflict } from "@/lib/api/editVersion";

/**
 * An edit form's side of optimistic locking: the copy its save names, and
 * what it shows when somebody else saved first (409 `EDIT_CONFLICT`, see
 * `lib/api/editVersion`). `StaleEditNotice` renders it.
 */
export interface EditConflict {
  /** The last save was refused: the record moved past this form's copy. */
  stale: boolean;
  isRefreshing: boolean;
  /** Load the record as it stands now; the notice goes away with it. */
  refresh: () => void;
  /** A save's variables, with the version of the copy they were made on. */
  named: <T extends object>(vars: T) => T & { version?: number };
  /**
   * An `onError` for the save: a conflict shows the notice, anything else
   * goes to *otherwise* as before.
   */
  onError: <E>(otherwise: (error: E) => void) => (error: E) => void;
}

/**
 * *version* is the copy the form's next save names — the record's, as the
 * form shows it — and *reload* brings the record back as it stands now.
 */
export function useEditConflict(
  version: number | undefined,
  reload: () => unknown,
): EditConflict {
  const [stale, setStale] = useState(false);
  const [isRefreshing, setRefreshing] = useState(false);
  const refresh = useCallback(() => {
    setRefreshing(true);
    void Promise.resolve(reload()).finally(() => {
      setRefreshing(false);
      setStale(false);
    });
  }, [reload]);
  return {
    stale,
    isRefreshing,
    refresh,
    named: (vars) => ({ ...vars, version }),
    onError: (otherwise) => (error) => {
      const conflict = isEditConflict(error);
      setStale(conflict);
      if (!conflict) otherwise(error);
    },
  };
}
