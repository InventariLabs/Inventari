import { useCallback, useRef, useState } from "react";
import { isEditConflict } from "@/lib/api/editVersion";

/**
 * An edit form's optimistic locking: the version its save names, and the notice
 * (`StaleEditNotice`) on 409 `EDIT_CONFLICT` (see `lib/api/editVersion`).
 */
export interface EditConflict {
  /** The last save was refused: the record moved past this form's copy. */
  stale: boolean;
  isRefreshing: boolean;
  /** Load the record as it stands now; the notice goes away with it. */
  refresh: () => void;
  /** A save's variables, with the version of the copy they were made on. */
  named: <T extends object>(vars: T) => T & { version?: number };
  /** The save's `onError`: a conflict shows the notice, other errors go to *otherwise*. */
  onError: <E>(otherwise: (error: E) => void) => (error: E) => void;
}

/**
 * *version* is the form's copy, *reload* refetches the record. While the notice
 * is up saves keep naming the refused copy, so a refetch cannot let a second Save
 * pass unreviewed; only Refresh lifts it.
 */
export function useEditConflict(
  version: number | undefined,
  reload: () => unknown,
): EditConflict {
  const [stale, setStale] = useState(false);
  const [isRefreshing, setRefreshing] = useState(false);
  const sent = useRef(version);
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
    named: (vars) => {
      if (!stale) sent.current = version;
      return { ...vars, version: sent.current };
    },
    onError: (otherwise) => (error) => {
      const conflict = isEditConflict(error);
      setStale(conflict);
      if (!conflict) otherwise(error);
    },
  };
}
