import { useCallback, useEffect, useState } from "react";

/**
 * The recipes ticked for a bulk action. It never holds one the reader cannot
 * see: a new `view` (search, filter, tab, order, page) starts it empty, and a
 * recipe that leaves the list of the same view is left out.
 */
export function useRecipeSelection(
  shown: readonly { id: string }[],
  view: string,
) {
  const [selectionMode, setSelectionMode] = useState(false);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    setTicked((prev) => (prev.size === 0 ? prev : new Set()));
  }, [view]);

  const selectedIds = new Set(
    shown.filter((r) => ticked.has(r.id)).map((r) => r.id),
  );
  const allSelected = shown.length > 0 && selectedIds.size === shown.length;

  const clearSelection = () => setTicked(new Set());
  const toggleSelectionMode = useCallback(() => {
    setSelectionMode((v) => !v);
    setTicked(new Set());
  }, []);

  return {
    selectionMode,
    selectedIds,
    allSelected,
    toggleSelectionMode,
    toggleSelect: (id: string) =>
      setTicked((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    toggleSelectAll: () =>
      allSelected
        ? clearSelection()
        : setTicked(new Set(shown.map((r) => r.id))),
    /** Unticks all but these; it ticks nothing, so a new view stays empty. */
    keepOnly: (ids: readonly string[]) =>
      setTicked((prev) => new Set(ids.filter((id) => prev.has(id)))),
    /** Ends the mode after an action that used the selection up. */
    finishSelection: () => {
      clearSelection();
      setSelectionMode(false);
    },
  };
}
