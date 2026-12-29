import { useState } from "react";
import { parseISO } from "date-fns";
import { useTranslation } from "react-i18next";
import { Sheet, SheetHeader } from "@/components/ui/Sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import type {
  MealPlanAddition,
  MealSlot,
} from "@/modules/recipes/types/mealplans";
import { formatLocale } from "@/utils/formatters";
import { kindLabels } from "./mealPlanEntry";
import { RecipeChoices } from "./RecipeChoices";
import { SlotNoteForm } from "./SlotNoteForm";
import { SlotProductForm } from "./SlotProductForm";

/** `data-[state=active]:flex`: a plain `flex` would show the hidden panels. */
const PANEL =
  "mt-0 min-h-0 flex-1 flex-col overflow-y-auto data-[state=active]:flex";

interface MealSlotSheetProps {
  date: string;
  slot: MealSlot;
  planId: string;
  /** Whether the reader may create a recipe from the empty list. */
  canWrite?: boolean;
  isAdding?: boolean;
  onAdd: (addition: MealPlanAddition) => void;
  onClose: () => void;
}

/** What goes into one meal of one day: a recipe, a product or a note. */
export function MealSlotSheet({
  date,
  slot,
  planId,
  canWrite = true,
  isAdding = false,
  onAdd,
  onClose,
}: MealSlotSheetProps) {
  const { t } = useTranslation("recipes");
  const [kind, setKind] = useState<string>("recipe");
  const kinds = kindLabels(t);
  const slotsInline = {
    BREAKFAST: t("meal_planner.slots_inline.breakfast"),
    LUNCH: t("meal_planner.slots_inline.lunch"),
    DINNER: t("meal_planner.slots_inline.dinner"),
    SNACK: t("meal_planner.slots_inline.snack"),
  };
  const weekday = new Intl.DateTimeFormat(formatLocale(), {
    weekday: "long",
  }).format(parseISO(date));
  const title = t("meal_planner.slot_title", {
    day: weekday.charAt(0).toLocaleUpperCase(formatLocale()) + weekday.slice(1),
    slot: slotsInline[slot],
  });

  return (
    <Sheet
      open
      onClose={onClose}
      zIndex="confirm"
      maxWidth="lg"
      aria-label={title}
    >
      <SheetHeader title={title} onClose={onClose} className="p-4" />
      <Tabs
        defaultValue="recipe"
        value={kind}
        onValueChange={setKind}
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        <TabsList className="mx-4 mt-3 shrink-0">
          {Object.entries(kinds).map(([value, label]) => (
            <TabsTrigger key={value} value={value} className="flex-1">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="recipe" className={PANEL}>
          <RecipeChoices
            date={date}
            slot={slot}
            planId={planId}
            canWrite={canWrite}
            onSelect={(recipeId) => onAdd({ recipe_id: recipeId })}
            onClose={onClose}
          />
        </TabsContent>
        <TabsContent value="product" className={PANEL}>
          <SlotProductForm isAdding={isAdding} onAdd={onAdd} />
        </TabsContent>
        <TabsContent value="note" className={PANEL}>
          <SlotNoteForm isAdding={isAdding} onAdd={onAdd} />
        </TabsContent>
      </Tabs>
    </Sheet>
  );
}
