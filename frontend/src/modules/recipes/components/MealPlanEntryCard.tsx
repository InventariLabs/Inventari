import type { ReactNode } from "react";
import { useDraggable } from "@dnd-kit/core";

import { DND_LABEL } from "@/lib/dndA11y";
import { CSS } from "@dnd-kit/utilities";
import { CheckCircle, ChefHat, GripVertical, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useHasPermission } from "@/hooks/useHasPermission";
import { cn } from "@/lib/utils";
import type { MealPlanEntry } from "@/modules/recipes/types/mealplans";
import { EntryKindIcon, entryAmount, entryName } from "./mealPlanEntry";

interface MealPlanEntryCardProps {
  entry: MealPlanEntry;
  isPast: boolean;
  /** Whether to offer cooking, removing and dragging the entry. */
  canWrite?: boolean;
  onCook: (id: string) => void;
  onEat: (id: string) => void;
  onRemove: (id: string) => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
}

/** How a meal stands, where its recipe was started or its day passed. */
function EntryState({
  entry,
  isPast,
  t,
}: Pick<MealPlanEntryCardProps, "entry" | "isPast" | "t">) {
  if (entry.picking_open) {
    return (
      <p className="text-xs font-medium text-on-warning">
        {t("recipes:picking.unfinished")}
      </p>
    );
  }
  // Only a recipe is cooked: a product is eaten, and a note is neither.
  const isRecipe = (entry.kind ?? "recipe") === "recipe";
  if (!isRecipe || !isPast || entry.is_completed) return null;
  return (
    <p className="text-xs text-on-muted/70 italic">
      {t("recipes:meal_planner.not_cooked")}
    </p>
  );
}

/** What can still be done with an entry: cook it or eat it. */
function EntryActions({
  entry,
  isPast,
  grip,
  onCook,
  onEat,
  t,
}: Pick<
  MealPlanEntryCardProps,
  "entry" | "isPast" | "onCook" | "onEat" | "t"
> & {
  /** The drag handle; false where the entry cannot move. */
  grip: ReactNode;
}) {
  // Cooking and eating check `recipes:consume`, not the plan's `recipes:write`:
  // the person at the stove and the one planning the week hold different grants.
  const canConsume = useHasPermission("recipes:consume");
  const name = entryName(entry);
  // An open session is finished from its card, past or cooked alike.
  const cooks =
    (entry.kind ?? "recipe") === "recipe" &&
    (entry.picking_open || (!isPast && !entry.is_completed));
  // What was eaten is often ticked off afterwards, so a past meal keeps it.
  const eats = entry.kind === "product" && !entry.is_completed;
  if (!cooks && !eats && !grip) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 mt-auto pt-0.5">
      {cooks && canConsume && (
        <Button
          size="content"
          type="button"
          variant="link"
          onClick={() => onCook(entry.id)}
          aria-label={
            entry.picking_open
              ? t("recipes:picking.resume_named", { recipe: name })
              : t("recipes:meal_planner.cook_now_named", { recipe: name })
          }
          className="p-0 text-xs text-accent-700 gap-0.5 min-h-8"
        >
          <ChefHat size={16} />
          {entry.picking_open
            ? t("recipes:picking.resume")
            : t("recipes:meal_planner.cook_now")}
        </Button>
      )}
      {eats && canConsume && (
        <Button
          size="content"
          type="button"
          variant="link"
          onClick={() => onEat(entry.id)}
          aria-label={t("recipes:meal_planner.eaten_named", { name })}
          className="p-0 text-xs text-accent-700 min-h-8"
        >
          {t("recipes:meal_planner.eaten")}
        </Button>
      )}
      {grip}
    </div>
  );
}

/**
 * A single meal plan entry, draggable to another (date, slot) cell by its grip.
 * The listeners live on the grip, not the card, so the cook and remove buttons
 * keep working.
 */
export function MealPlanEntryCard({
  entry,
  isPast,
  canWrite = true,
  onCook,
  onEat,
  onRemove,
  t,
}: MealPlanEntryCardProps) {
  const name = entryName(entry);
  const amount = entryAmount(entry, t);
  const isNote = entry.kind === "note";
  const isProduct = entry.kind === "product";
  const moves = !isPast && !entry.is_completed;
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({
      id: entry.id,
      data: { type: "meal-plan-entry", [DND_LABEL]: name },
    });

  const style = {
    transform: CSS.Translate.toString(transform),
    opacity: isDragging ? 0.4 : 1,
    zIndex: isDragging ? "var(--z-sticky)" : undefined,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "min-h-24 rounded border p-1.5 flex flex-col gap-0.5 relative [container-type:inline-size]",
        isPast
          ? "bg-surface-inset/30 border-border/50"
          : "bg-surface-card border-border",
        isNote && "border-dashed border-amber-200 bg-amber-50",
        entry.is_completed && "border-accent/50",
        isDragging && "shadow-lg ring-1 ring-primary/40",
      )}
    >
      {entry.is_completed && (
        <CheckCircle
          size={12}
          className="absolute top-1 right-1 text-accent"
          aria-label={t(
            isProduct
              ? "recipes:meal_planner.eaten"
              : "recipes:meal_planner.completed",
          )}
        />
      )}

      {/* The name keeps clear of the remove button in the corner: beside it in a
          wide card, and under it in a narrow one, where it takes the full width.
          Beside both the icon and the button it would break every few letters. */}
      <div className="flex min-h-8 flex-col items-start [@container(min-width:8rem)]:flex-row [@container(min-width:8rem)]:gap-1 [@container(min-width:8rem)]:pr-9">
        <div className="min-h-7 shrink-0 [@container(min-width:8rem)]:min-h-0">
          <EntryKindIcon entry={entry} t={t} />
        </div>
        <p
          className={cn(
            "min-w-0 max-w-full break-words text-xs font-medium leading-tight",
            isNote ? "line-clamp-4" : "line-clamp-2",
          )}
        >
          {name}
        </p>
      </div>

      {amount && <p className="text-xs text-on-muted">{amount}</p>}

      <EntryState entry={entry} isPast={isPast} t={t} />

      {/* Remove sits in the corner, away from the grip: side by side, a thumb
          aiming at the grip presses "remove this meal". */}
      {moves && canWrite && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => onRemove(entry.id)}
          // Named after its meal, or a week of cards reads as one "Remove meal
          // from plan" after another.
          aria-label={t("recipes:meal_planner.remove_entry_named", {
            recipe: name,
          })}
          title={t("recipes:meal_planner.remove_entry")}
          className="absolute right-0.5 top-0.5 text-on-muted hover:text-on-danger md:h-8 md:w-8"
        >
          <X size={16} aria-hidden="true" />
        </Button>
      )}

      {canWrite && (
        <EntryActions
          entry={entry}
          isPast={isPast}
          grip={
            moves && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                {...attributes}
                {...listeners}
                // The calendar finds this handle by its entry, to give back the
                // focus lost when the card remounts in another cell
                // (MealPlanCalendar's entryToRefocus).
                data-entry-handle={entry.id}
                aria-label={t("recipes:meal_planner.drag_to_move_named", {
                  recipe: name,
                })}
                title={t("recipes:meal_planner.drag_to_move")}
                className="ml-auto text-on-muted hover:text-on cursor-grab active:cursor-grabbing touch-none hover:bg-transparent md:h-8 md:w-8"
              >
                <GripVertical size={16} />
              </Button>
            )
          }
          onCook={onCook}
          onEat={onEat}
          t={t}
        />
      )}
    </div>
  );
}
