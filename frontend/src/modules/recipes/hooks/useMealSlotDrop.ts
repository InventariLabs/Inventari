import { useDroppable } from "@dnd-kit/core";
import { format, parseISO } from "date-fns";
import { DND_LABEL } from "@/lib/dndA11y";
import { dateFnsLocale } from "@/modules/recipes/dateFnsLocale";
import type { MealSlot } from "@/modules/recipes/types/mealplans";

/** One meal of one day as a place to drop a dish on, and its words. */
export function useMealSlotDrop({
  date,
  slot,
  slotLabel,
  isPast,
  canWrite,
  t,
}: {
  date: string;
  slot: MealSlot;
  slotLabel: string;
  isPast: boolean;
  canWrite: boolean;
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  // A slot nobody can put a meal in: past, or an account that may not plan.
  // The two are equally inert, so they share one name here — but only here,
  // because "you missed it" and "you may not" are different sentences and the
  // dish still tells them apart.
  const locked = isPast || !canWrite;
  const day = format(parseISO(date), "EEEE d MMM", {
    locale: dateFnsLocale(),
  });
  const { setNodeRef, isOver } = useDroppable({
    id: `${date}::${slot}`,
    data: {
      type: "meal-plan-cell",
      date,
      slot,
      isPast,
      [DND_LABEL]: `${slotLabel}, ${day}`,
    },
    disabled: locked,
  });
  return {
    setNodeRef,
    locked,
    /** Only a slot that would take the dish lights up under it. */
    highlighted: isOver && !locked,
    // Twenty-one buttons on this screen, each naming its own slot: "Add a meal
    // to this slot" would be one name for all of them. Which slot is exactly
    // what a reader who cannot see the plan needs to be told.
    addLabel: t("recipes:meal_planner.add_to_slot_named", {
      slot: slotLabel,
      day,
    }),
  };
}
