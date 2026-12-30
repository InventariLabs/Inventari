import { useState } from "react";
import { arrayMove } from "@dnd-kit/sortable";
import type { IngredientDraft } from "@/modules/recipes/components/RecipeIngredientRow";

/** A group of ingredient lines as the form edits it. Rows point at its key, so a
 * heading can be retyped without moving them. */
export interface SectionDraft {
  key: number;
  name: string;
}

/** The groups a loaded recipe's lines name, and the lines pointing at them. */
function draftSections(rows: IngredientDraft[]) {
  const names = [
    ...new Set(rows.flatMap((row) => row.section_name || [])),
  ] as string[];
  return {
    sections: names.map((name, key): SectionDraft => ({ key, name })),
    rows: rows.map((row): IngredientDraft => ({
      ...row,
      _section: row.section_name ? names.indexOf(row.section_name) : null,
    })),
  };
}

/** The lines in the order the form shows and saves them, ungrouped first, each
 * under its group's current name. */
function arrangeRows(
  rows: IngredientDraft[],
  sections: SectionDraft[],
): IngredientDraft[] {
  const under = (key: number | null, name: string | null) =>
    rows
      .filter((row) => (row._section ?? null) === key)
      .map((row) => ({ ...row, section_name: name }));
  return [
    ...under(null, null),
    ...sections.flatMap((s) => under(s.key, s.name.trim() || null)),
  ];
}

/** The ingredient lines of the recipe form and the groups they stand in. */
export function useIngredientRows(
  loaded: () => IngredientDraft[],
  emptyRow: (key: number) => IngredientDraft,
) {
  const [initial] = useState(() => draftSections(loaded()));
  const [ingredients, setIngredients] = useState(initial.rows);
  const [sections, setSections] = useState(initial.sections);
  const [nextKey, setNextKey] = useState(initial.rows.length);

  const newRow = (section: number | null) => ({
    ...emptyRow(nextKey),
    _section: section,
  });

  const addIngredient = (section: number | null = null) => {
    setIngredients((prev) => [...prev, newRow(section)]);
    setNextKey((k) => k + 1);
  };

  const removeIngredient = (key: number) => {
    setIngredients((prev) => prev.filter((i) => i._key !== key));
  };

  /** Puts a line where another one stands. */
  const moveIngredient = (key: number, over: number) => {
    setIngredients((prev) => {
      const from = prev.findIndex((i) => i._key === key);
      const to = prev.findIndex((i) => i._key === over);
      if (from === -1 || to === -1) return prev;
      return arrayMove(prev, from, to);
    });
  };

  const updateIngredient = (
    key: number,
    field: keyof IngredientDraft,
    value: IngredientDraft[keyof IngredientDraft],
  ) => {
    setIngredients((prev) =>
      prev.map((i) => (i._key === key ? { ...i, [field]: value } : i)),
    );
  };

  /** A new group with a line to type in; a form that holds only its untouched
   * first line moves that one in instead. */
  const addSection = () => {
    setSections((prev) => [...prev, { key: nextKey, name: "" }]);
    setIngredients((prev) =>
      prev.length === 1 && !prev[0].name.trim()
        ? [{ ...prev[0], _section: nextKey }]
        : [...prev, newRow(nextKey)],
    );
    setNextKey((k) => k + 1);
  };

  const renameSection = (key: number, name: string) => {
    setSections((prev) =>
      prev.map((s) => (s.key === key ? { ...s, name } : s)),
    );
  };

  /** Takes the heading away; its lines stay, ungrouped. */
  const removeSection = (key: number) => {
    setSections((prev) => prev.filter((s) => s.key !== key));
    setIngredients((prev) =>
      prev.map((i) => (i._section === key ? { ...i, _section: null } : i)),
    );
  };

  return {
    rows: arrangeRows(ingredients, sections),
    sections,
    setIngredients,
    addIngredient,
    removeIngredient,
    moveIngredient,
    updateIngredient,
    addSection,
    renameSection,
    removeSection,
  };
}
