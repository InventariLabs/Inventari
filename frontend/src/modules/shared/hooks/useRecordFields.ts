import { useCallback, useState } from "react";

/** The fields of `current` that differ from `base` — an edit in progress. */
export function changedSince<T extends object>(
  base: T,
  current: T,
): Partial<T> {
  const baseFields = base as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(current).filter(
      ([key, value]) =>
        JSON.stringify(value) !== JSON.stringify(baseFields[key]),
    ),
  ) as Partial<T>;
}

interface RecordFieldsState<R, F> {
  identity: string | null;
  record: R;
  /** The stored values the fields are compared with. */
  base: F;
  fields: F;
}

/**
 * Form fields over a stored record that is refetched under them. What the
 * reader has changed stays as typed; every other field takes the record's
 * answer, so a save of the whole form does not write old values back.
 *
 * `identity` says which record this is: another one starts the fields anew, and
 * `null` (a closed sheet, a record not read yet) counts nothing as changed and
 * makes the next opening start anew. `record` has to keep its reference between
 * renders, as query data does.
 *
 * A setter called late, by a save of a record since left, does nothing.
 */
export function useRecordFields<R, F extends object>(
  record: R,
  read: (record: R) => F,
  identity: string | null = "",
) {
  const [state, setState] = useState<RecordFieldsState<R, F>>(() => {
    const stored = read(record);
    return { identity, record, base: stored, fields: stored };
  });

  let current = state;
  if (identity === null) {
    // The fields stay as they are for a sheet on its way out.
    if (state.identity !== null) {
      current = { ...state, identity };
      setState(current);
    }
  } else if (state.identity !== identity) {
    const stored = read(record);
    current = { identity, record, base: stored, fields: stored };
    setState(current);
  } else if (state.record !== record) {
    current = followed({ ...state, record }, read);
    setState(current);
  }

  const update = useCallback(
    (change: (state: RecordFieldsState<R, F>) => RecordFieldsState<R, F>) =>
      setState((prev) => (prev.identity === identity ? change(prev) : prev)),
    [identity],
  );
  const setFields = useCallback(
    (next: F | ((prev: F) => F)) =>
      update((prev) => ({
        ...prev,
        fields: typeof next === "function" ? next(prev.fields) : next,
      })),
    [update],
  );
  const setField = useCallback(
    <K extends keyof F>(key: K, value: F[K]) =>
      setFields((prev) => ({ ...prev, [key]: value })),
    [setFields],
  );
  /**
   * Takes the fields a save has stored: from then on only what is typed past
   * them counts as a change.
   */
  const markSaved = useCallback(
    (saved: Partial<F>) =>
      update((prev) => ({ ...prev, base: { ...prev.base, ...saved } })),
    [update],
  );
  /**
   * Shows the record in every unchanged field. For after a save the server
   * reduced to what it already had: the refetch then brings no new record.
   */
  const takeStored = () => update((prev) => followed(prev, read));

  const changed: Partial<F> =
    current.identity === null ? {} : changedSince(current.base, current.fields);

  return {
    fields: current.fields,
    changed,
    isDirty: Object.keys(changed).length > 0,
    setField,
    setFields,
    markSaved,
    takeStored,
  };
}

function followed<R, F extends object>(
  state: RecordFieldsState<R, F>,
  read: (record: R) => F,
): RecordFieldsState<R, F> {
  const stored = read(state.record);
  return {
    ...state,
    base: stored,
    fields: { ...stored, ...changedSince(state.base, state.fields) },
  };
}
