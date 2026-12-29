import { useEffect, useRef, useState } from "react";
import type { LineItem, LineItemProduct, LineItemSearchState } from "./types";

/**
 * The picker's focus, dismissal, keyboard selection and blur grace window.
 *
 * `panelOpen` renders the panel, the empty "No products found" included;
 * `suggestionsOpen` is the listbox announced through aria, which the empty
 * panel does not have.
 */
export function useLineItemPicker({
  search,
  line,
  onUpdate,
  onSelectProduct,
}: {
  search: LineItemSearchState;
  line: LineItem;
  onUpdate: (updates: Partial<LineItem>) => void;
  onSelectProduct: (product: LineItemProduct, chosen: boolean) => void;
}) {
  const [isFocused, setIsFocused] = useState(false);
  // Dismissed with Escape while the input kept the focus; typing brings the
  // panel back.
  const [pickerDismissed, setPickerDismissed] = useState(false);
  const [pickedIndex, setSelectedIndex] = useState(-1);
  // The first match is highlighted until the arrows move off it, so Enter takes
  // what the list shows as chosen. While a new query is in flight the old list
  // is not offered: Enter belongs to what is typed now.
  const selectedIndex =
    pickedIndex >= 0
      ? pickedIndex
      : search.results.length > 0 && !search.isLoading
        ? 0
        : -1;

  const handleSearchChange = (value: string) => {
    // An input that never lost the focus gets no focus event to reopen a picker
    // dismissed with Escape.
    setPickerDismissed(false);
    onUpdate({ name: value });
    setSelectedIndex(-1);
    if (value.trim().length >= 2) {
      search.onQuery(value);
    } else {
      search.onClear();
    }
  };

  const handleSelect = (product: LineItemProduct, chosen = true) => {
    onSelectProduct(product, chosen);
    search.onClear();
    setSelectedIndex(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // The picker owns the first Escape even with no results: the empty panel is
    // open too, and the press would otherwise raise the sheet's discard
    // question. The next Escape is the sheet's.
    if (e.key === "Escape") {
      search.onClear();
      setSelectedIndex(-1);
      setPickerDismissed(true);
      return;
    }

    if (search.results.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex(
        selectedIndex < search.results.length - 1
          ? selectedIndex + 1
          : selectedIndex,
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex(selectedIndex > 0 ? selectedIndex - 1 : selectedIndex);
    } else if (e.key === "Enter" && selectedIndex >= 0) {
      e.preventDefault();
      // Enter names the product; the row listed first counts as picked only if
      // the arrows went to it.
      handleSelect(search.results[selectedIndex], pickedIndex >= 0);
    }
  };

  // Kept so unmount can cancel the blur timer: a row removed inside the 200 ms
  // window must not set state on a dead component.
  const blurTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (blurTimerRef.current !== null) {
        clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
    };
  }, []);

  const handleBlur = () => {
    if (blurTimerRef.current !== null) {
      clearTimeout(blurTimerRef.current);
    }
    blurTimerRef.current = window.setTimeout(() => {
      blurTimerRef.current = null;
      setIsFocused(false);
    }, 200);
  };

  const handleFocus = () => {
    // A blur still in its grace window would close the panel under an input
    // that has the focus again.
    if (blurTimerRef.current !== null) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
    setIsFocused(true);
    setPickerDismissed(false);
    // A line that opens with a name (a saved draft, a pasted list) has not been
    // searched yet; without this its panel would say "No products found".
    if (line.name.trim().length >= 2) search.onQuery(line.name);
  };

  const panelOpen = isFocused && !pickerDismissed;
  const dismiss = () => setPickerDismissed(true);
  const typedName = line.name.trim();
  const createNew = search.createNew;

  return {
    isFocused,
    panelOpen,
    suggestionsOpen: panelOpen && search.results.length > 0,
    selectedIndex,
    handleSearchChange,
    handleSelect,
    handleKeyDown,
    handleBlur,
    handleFocus,
    // What the suggestion panel is told about this line's search.
    dropdown: {
      results: search.results,
      isLoading: search.isLoading,
      error: search.error,
      onRetry: () => search.onQuery(line.name),
      scope: search.scope,
      selectedIndex,
      lineName: line.name,
      onSelect: handleSelect,
      onRequestClose: dismiss,
      createLabel: createNew?.label(typedName),
      onCreate: createNew && (() => createNew.onCreate(line.key, typedName)),
    },
  };
}
