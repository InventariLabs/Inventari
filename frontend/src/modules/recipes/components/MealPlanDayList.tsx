import { useEffect, useRef, useState } from "react";
import { useDraggable } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { format, isBefore, isSameDay, startOfToday } from "date-fns";
import {
  CheckCircle,
  ChefHat,
  ChevronDown,
  GripVertical,
  Plus,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useHasPermission } from "@/hooks/useHasPermission";
import { DND_LABEL } from "@/lib/dndA11y";
import { cn } from "@/lib/utils";
import { useMealSlotDrop } from "@/modules/recipes/hooks/useMealSlotDrop";
import type {
  MealPlanEntry,
  MealSlot,
} from "@/modules/recipes/types/mealplans";
import { formatLocale } from "@/utils/formatters";

type Translate = (key: string, opts?: Record<string, unknown>) => string;

interface MealPlanDayListProps {
  days: Date[];
  slots: MealSlot[];
  slotLabelOf: (slot: MealSlot) => string;
  entriesOf: (date: string, slot: MealSlot) => MealPlanEntry[];
  canWrite: boolean;
  onAdd: (date: string, slot: MealSlot) => void;
  onRemove: (entryId: string) => void;
  onCook: (entryId: string) => void;
  t: Translate;
}

/**
 * The plan on a phone: a frame per day, a row per meal. Meals side by side
 * would leave a cell 85px, and a plan can carry four of them.
 */
export function MealPlanDayList({
  days,
  slots,
  slotLabelOf,
  entriesOf,
  canWrite,
  onAdd,
  onRemove,
  onCook,
  t,
}: MealPlanDayListProps) {
  const today = startOfToday();
  // One dish at a time shows what can be done with it. Kept here, not in the
  // dish, so that a dish moved to another meal lands open, its grip in reach.
  const [openId, setOpenId] = useState<string | null>(null);

  // A plan opens on today. When today leads the plan it is in view already,
  // and what stands above the days stays in view with it.
  const todayRef = useRef<HTMLElement>(null);
  const todayLeads = days.length > 0 && isSameDay(days[0], today);
  const scrollsToToday = useRef(!todayLeads);
  useEffect(() => {
    if (!scrollsToToday.current) return;
    // A frame later the page's title, which its own effect sets, has taken its
    // height above the plan.
    const frame = requestAnimationFrame(() => {
      scrollsToToday.current = false;
      todayRef.current?.scrollIntoView?.({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const dayName = new Intl.DateTimeFormat(formatLocale(), {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <div className="space-y-3">
      {days.map((day) => {
        const date = format(day, "yyyy-MM-dd");
        const isToday = isSameDay(day, today);
        return (
          <section
            key={date}
            ref={isToday ? todayRef : undefined}
            className={cn(
              "scroll-mt-2 rounded-2xl border bg-surface-card",
              isToday ? "border-primary-500" : "border-border",
            )}
          >
            <h3
              aria-current={isToday ? "date" : undefined}
              className={cn(
                "flex items-baseline justify-between gap-2 rounded-t-2xl px-3 py-2 text-sm font-semibold text-on",
                isToday && "bg-primary-50",
              )}
            >
              <span className="block first-letter:uppercase">
                {dayName.format(day)}
              </span>
              {isToday && (
                <span className="text-xs font-medium text-on-primary">
                  {t("common:datePresets.today")}
                </span>
              )}
            </h3>
            {slots.map((slot) => (
              <MealRow
                key={slot}
                date={date}
                slot={slot}
                slotLabel={slotLabelOf(slot)}
                entries={entriesOf(date, slot)}
                isPast={isBefore(day, today)}
                canWrite={canWrite}
                openId={openId}
                onToggle={(id) =>
                  setOpenId((current) => (current === id ? null : id))
                }
                onAdd={onAdd}
                onRemove={onRemove}
                onCook={onCook}
                t={t}
              />
            ))}
          </section>
        );
      })}
    </div>
  );
}

function MealRow({
  date,
  slot,
  slotLabel,
  entries,
  isPast,
  canWrite,
  openId,
  onToggle,
  onAdd,
  onRemove,
  onCook,
  t,
}: {
  date: string;
  slot: MealSlot;
  slotLabel: string;
  entries: MealPlanEntry[];
  isPast: boolean;
  canWrite: boolean;
  openId: string | null;
  onToggle: (entryId: string) => void;
  onAdd: (date: string, slot: MealSlot) => void;
  onRemove: (entryId: string) => void;
  onCook: (entryId: string) => void;
  t: Translate;
}) {
  const { setNodeRef, locked, highlighted, addLabel } = useMealSlotDrop({
    date,
    slot,
    slotLabel,
    isPast,
    canWrite,
    t,
  });
  return (
    <div
      ref={setNodeRef}
      data-testid="meal-row"
      className={cn(
        "relative flex items-start border-t border-border pl-3 last:rounded-b-2xl",
        highlighted && "bg-accent/10 ring-1 ring-inset ring-accent/40",
      )}
    >
      <p className="flex min-h-touch w-24 shrink-0 items-center break-words pr-2 text-xs text-on-secondary">
        {slotLabel}
      </p>
      <div className="min-w-0 flex-1">
        {entries.map((entry) => (
          <DishLine
            key={entry.id}
            entry={entry}
            isPast={isPast}
            canWrite={canWrite}
            open={openId === entry.id}
            onToggle={() => onToggle(entry.id)}
            onRemove={onRemove}
            onCook={onCook}
            t={t}
          />
        ))}
      </div>
      {!locked && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={addLabel}
          title={addLabel}
          onClick={() => onAdd(date, slot)}
          className={cn(
            "shrink-0 text-on-muted",
            // An empty meal has nothing else to tap: its whole row adds.
            entries.length === 0 && "static after:absolute after:inset-0",
          )}
        >
          <Plus size={16} aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

/** What stands under a dish's name: how much of it, and how it stands. */
function DishState({
  entry,
  isPast,
  t,
}: {
  entry: MealPlanEntry;
  isPast: boolean;
  t: Translate;
}) {
  return (
    <span className="block text-xs text-on-muted">
      {t("recipes:meal_planner.servings", { count: entry.servings })}
      {entry.picking_open && (
        <>
          {" · "}
          <span className="font-medium text-on-warning">
            {t("recipes:picking.unfinished")}
          </span>
        </>
      )}
      {isPast && !entry.is_completed && !entry.picking_open && (
        <>
          {" · "}
          <span>{t("recipes:meal_planner.not_cooked")}</span>
        </>
      )}
    </span>
  );
}

function DishLine({
  entry,
  isPast,
  canWrite,
  open,
  onToggle,
  onRemove,
  onCook,
  t,
}: {
  entry: MealPlanEntry;
  isPast: boolean;
  canWrite: boolean;
  open: boolean;
  onToggle: () => void;
  onRemove: (entryId: string) => void;
  onCook: (entryId: string) => void;
  t: Translate;
}) {
  // Cooking checks `recipes:consume`, not the plan's `recipes:write`.
  const canConsume = useHasPermission("recipes:consume");
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({
      id: entry.id,
      data: { type: "meal-plan-entry", [DND_LABEL]: entry.recipe_name },
    });
  const canChange = canWrite && !isPast && !entry.is_completed;
  // An open picking is finished from its dish, past or cooked alike.
  const cooks = canWrite && canConsume && (canChange || entry.picking_open);

  const words = (
    <span className="min-w-0 flex-1">
      <span
        className={cn(
          "block break-words text-sm font-medium leading-tight text-on",
          !open && "line-clamp-2",
        )}
      >
        {entry.recipe_name}
      </span>
      <DishState entry={entry} isPast={isPast} t={t} />
    </span>
  );
  const done = entry.is_completed && (
    <CheckCircle
      size={16}
      className="shrink-0 text-accent"
      aria-label={t("recipes:meal_planner.completed")}
    />
  );

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        zIndex: isDragging ? "var(--z-sticky)" : undefined,
      }}
      className={cn(
        isDragging && "relative rounded bg-surface-card opacity-60 shadow-lg",
      )}
    >
      {canChange || cooks ? (
        <Button
          type="button"
          variant="ghost"
          size="content"
          aria-expanded={open}
          onClick={onToggle}
          className="min-h-touch w-full justify-start rounded px-0 py-1 text-left hover:bg-transparent"
        >
          {words}
          {done}
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={cn(
              "shrink-0 text-on-muted transition-transform",
              open && "rotate-180",
            )}
          />
        </Button>
      ) : (
        <div className="flex min-h-touch items-center gap-2 py-1 pr-3">
          {words}
          {done}
        </div>
      )}
      {open && (canChange || cooks) && (
        // As wide as the day's frame: beside the meal's name three controls
        // would stand under one another at 320px.
        <div className="-ml-24 -mr-11 flex flex-wrap items-center gap-1 pb-2">
          {cooks && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              leftIcon={<ChefHat size={16} aria-hidden="true" />}
              onClick={() => onCook(entry.id)}
              aria-label={t(
                entry.picking_open
                  ? "recipes:picking.resume_named"
                  : "recipes:meal_planner.cook_now_named",
                { recipe: entry.recipe_name },
              )}
            >
              {t(
                entry.picking_open
                  ? "recipes:picking.resume"
                  : "recipes:meal_planner.cook_now",
              )}
            </Button>
          )}
          {canChange && (
            <>
              <Button
                type="button"
                variant="ghostDanger"
                size="sm"
                leftIcon={<X size={16} aria-hidden="true" />}
                onClick={() => onRemove(entry.id)}
                aria-label={t("recipes:meal_planner.remove_entry_named", {
                  recipe: entry.recipe_name,
                })}
                title={t("recipes:meal_planner.remove_entry")}
              >
                {t("common:actions.remove")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                {...attributes}
                {...listeners}
                // The calendar gives the keyboard back its place by this name
                // after a move (see MealPlanCalendar's entryToRefocus).
                data-entry-handle={entry.id}
                aria-label={t("recipes:meal_planner.drag_to_move_named", {
                  recipe: entry.recipe_name,
                })}
                title={t("recipes:meal_planner.drag_to_move")}
                className="ml-auto cursor-grab touch-none text-on-muted active:cursor-grabbing"
              >
                <GripVertical size={16} aria-hidden="true" />
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
