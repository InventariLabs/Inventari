import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { SheetActions, SheetBody, SheetFooter } from "@/components/ui/Sheet";
import type { MealPlanAddition } from "@/modules/recipes/types/mealplans";

/** A few words for a slot that needs no recipe and no shopping. */
export function SlotNoteForm({
  isAdding,
  onAdd,
}: {
  isAdding: boolean;
  onAdd: (addition: MealPlanAddition) => void;
}) {
  const { t } = useTranslation("recipes");
  const [note, setNote] = useState("");
  const words = note.trim();
  const quickNotes = [
    t("meal_planner.quick_notes.eating_out"),
    t("meal_planner.quick_notes.leftovers"),
    t("meal_planner.quick_notes.takeaway"),
  ];

  function submit(event: FormEvent) {
    event.preventDefault();
    if (words) onAdd({ notes: words });
  }

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetBody className="flex flex-col gap-3 p-4">
        <Input
          label={t("meal_planner.note")}
          placeholder={t("meal_planner.note_placeholder")}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          {quickNotes.map((text) => (
            <Button
              key={text}
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setNote(text)}
            >
              {text}
            </Button>
          ))}
        </div>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button type="submit" disabled={!words || isAdding}>
            {t("meal_planner.add_to_the_plan")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </form>
  );
}
