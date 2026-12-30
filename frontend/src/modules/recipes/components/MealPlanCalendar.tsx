import { Fragment, useEffect, useState } from "react";
import {
  format,
  addDays,
  parseISO,
  isBefore,
  isSameDay,
  startOfToday,
} from "date-fns";
import { DndContext, type DragEndEvent } from "@dnd-kit/core";
import { MealPlanScroller } from "./MealPlanScroller";
import { MealPlanCell } from "./MealPlanCell";
import { MealPlanDayList } from "./MealPlanDayList";
import type {
  MealPlan,
  MealPlanEntry,
  MealSlot,
} from "@/modules/recipes/types/mealplans";
import { dateFnsLocale } from "@/modules/recipes/dateFnsLocale";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useDndA11y, useDndSensors } from "@/lib/dndA11y";
import { cn } from "@/lib/utils";
import { formatNumberLocale } from "@/utils/formatters";

interface MealPlanCalendarProps {
  plan: MealPlan;
  /** Whether the reader may change the plan; threaded to every cell. */
  canWrite?: boolean;
  onAddEntry: (date: string, slot: MealSlot) => void;
  onRemoveEntry: (entryId: string) => void;
  onCookEntry: (entryId: string) => void;
  onEatEntry: (entryId: string) => void;
  onMoveEntry: (entryId: string, date: string, slot: MealSlot) => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
}

const SLOT_ORDER: MealSlot[] = ["BREAKFAST", "LUNCH", "DINNER", "SNACK"];

function getDaysInRange(startDate: string, endDate: string): Date[] {
  const days: Date[] = [];
  const start = parseISO(startDate);
  const end = parseISO(endDate);
  let current = start;
  while (current <= end) {
    days.push(current);
    current = addDays(current, 1);
  }
  return days;
}

/** The calories of each day, under its column. */
function KcalRow({
  days,
  nutritionByDay,
  t,
}: {
  days: Date[];
  nutritionByDay: Map<string, MealPlan["daily_nutrition_summary"][number]>;
  t: MealPlanCalendarProps["t"];
}) {
  return (
    <>
      <div className="sticky left-0 z-10 bg-surface shadow-[1px_0_0_0_rgb(var(--border-default))] flex items-center justify-end pr-2">
        <span className="text-xs font-medium text-on-muted">
          {t("recipes:meal_planner.kcal")}
        </span>
      </div>
      {days.map((day) => {
        const date = format(day, "yyyy-MM-dd");
        const nutrition = nutritionByDay.get(date);
        const kcal = nutrition?.calories_kcal;
        // A day only partly measured must not read as its whole sum.
        const partial =
          kcal != null && nutrition != null && nutrition.coverage < 1
            ? t("recipes:nutrition.incomplete_warning", {
                pct: Math.round(nutrition.coverage * 100),
              })
            : undefined;
        return (
          <p
            key={date}
            data-testid={`kcal-${date}`}
            title={partial}
            className="py-1 text-center text-xs tabular-nums text-on-muted"
          >
            {kcal != null
              ? `${partial ? "~" : ""}${formatNumberLocale(kcal, 0)}`
              : "–"}
            {partial && <span className="sr-only"> {partial}</span>}
          </p>
        );
      })}
    </>
  );
}

export function MealPlanCalendar({
  plan,
  canWrite = true,
  onAddEntry,
  onRemoveEntry,
  onCookEntry,
  onEatEntry,
  onMoveEntry,
  t,
}: MealPlanCalendarProps) {
  /**
   * The week turns its axis on a phone: at 390px the grid shows two and a half
   * days of seven, and this screen exists to show the whole week. Rendered once
   * per viewport size (useMediaQuery), so both shapes are testable in jsdom.
   */
  const isNarrow = useMediaQuery("(max-width: 767px)");
  const days = getDaysInRange(plan.start_date, plan.end_date);
  const today = startOfToday();
  // Named as well as tinted: the tint alone says nothing to a reader who cannot
  // see it.
  const todayLabel = t("common:datePresets.today");
  const activeSlots = SLOT_ORDER.filter((s) => plan.enabled_slots.includes(s));
  const slotLabelOf = (slot: MealSlot) =>
    t(`meal_planner.slots.${slot.toLowerCase()}`);

  const entriesBySlotAndDate = new Map<string, MealPlanEntry[]>();
  for (const entry of plan.entries) {
    const key = `${entry.date}::${entry.slot}`;
    const list = entriesBySlotAndDate.get(key) ?? [];
    list.push(entry);
    entriesBySlotAndDate.set(key, list);
  }

  const nutritionByDay = new Map(
    plan.daily_nutrition_summary.map((day) => [day.date, day]),
  );

  // No sortable coordinates: entries are useDraggable and cells useDroppable,
  // and with no SortableContext here that getter answers undefined, so the
  // arrows would not move a lifted entry.
  const sensors = useDndSensors(6, false);
  const dndA11y = useDndA11y();

  // Where the focus goes back to after a move. The card remounts in the other
  // cell, so the focused node is gone and focus falls to the body. The cell is
  // remembered too: the move is optimistic and drawn in a later render, and
  // until then the old node is still on screen.
  const [entryToRefocus, setEntryToRefocus] = useState<{
    id: string;
    date: string;
    slot: MealSlot;
  } | null>(null);

  useEffect(() => {
    if (!entryToRefocus) return;
    const landed = plan.entries.some(
      (candidate) =>
        candidate.id === entryToRefocus.id &&
        candidate.date === entryToRefocus.date &&
        candidate.slot === entryToRefocus.slot,
    );
    if (!landed) return;
    // The grip itself, or what wraps the phone's menu button.
    const marked = document.querySelector<HTMLElement>(
      `[data-entry-handle="${entryToRefocus.id}"]`,
    );
    const handle = marked?.matches("button")
      ? marked
      : marked?.querySelector("button");
    if (!handle) return;
    handle.focus();
    setEntryToRefocus(null);
  }, [entryToRefocus, plan.entries]);

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over) return;
    const overData = over.data.current as
      | { type?: string; date?: string; slot?: MealSlot; isPast?: boolean }
      | undefined;
    if (overData?.type !== "meal-plan-cell") return;
    if (overData.isPast || !overData.date || !overData.slot) return;
    moveEntry(String(active.id), overData.date, overData.slot);
  }

  function moveEntry(entryId: string, date: string, slot: MealSlot) {
    const entry = plan.entries.find((candidate) => candidate.id === entryId);
    onMoveEntry(entryId, date, slot);
    // Only a move to another cell remounts the card; a drop in place keeps the
    // focus.
    if (entry && (entry.date !== date || entry.slot !== slot)) {
      setEntryToRefocus({ id: entryId, date, slot });
    }
  }

  if (isNarrow) {
    return (
      <MealPlanDayList
        days={days}
        slots={activeSlots}
        slotLabelOf={slotLabelOf}
        entriesOf={(date, slot) =>
          entriesBySlotAndDate.get(`${date}::${slot}`) ?? []
        }
        canWrite={canWrite}
        onAdd={onAddEntry}
        onRemove={onRemoveEntry}
        onCook={onCookEntry}
        onEat={onEatEntry}
        onMove={moveEntry}
        t={t}
      />
    );
  }

  return (
    <DndContext
      sensors={sensors}
      onDragEnd={handleDragEnd}
      accessibility={dndA11y}
    >
      {/* The grid is at least 600px wide and scrolls inside itself. The fade on
          the trailing edge says there is more that way, and the shadow keeps
          cells from sliding unannounced under the sticky label column. The
          padding gives the filled cells' -m-0.5 room, or the last column runs
          2px past the track and makes the grid scroll. */}
      <MealPlanScroller>
        <div
          className="grid gap-1.5 min-w-[600px] p-0.5"
          style={{
            gridTemplateColumns: `80px repeat(${days.length}, minmax(100px, 1fr))`,
          }}
        >
          <div className="sticky left-0 z-10 bg-surface shadow-[1px_0_0_0_rgb(var(--border-default))]" />
          {days.map((day) => {
            const isToday = isSameDay(day, today);
            return (
              <div
                key={day.toISOString()}
                aria-current={isToday ? "date" : undefined}
                className={cn(
                  "text-center pb-1",
                  isToday && "rounded-t-lg bg-primary-50",
                )}
              >
                <p
                  className={cn(
                    "text-xs font-medium",
                    isToday ? "text-on-primary" : "text-on-muted",
                  )}
                >
                  {isToday
                    ? todayLabel
                    : format(day, "EEE", { locale: dateFnsLocale() })}
                </p>
                <p className="text-sm font-semibold">
                  {format(day, "d MMM", { locale: dateFnsLocale() })}
                </p>
              </div>
            );
          })}

          {activeSlots.map((slot) => {
            const slotLabel = slotLabelOf(slot);
            return (
              <Fragment key={slot}>
                <div className="sticky left-0 z-10 bg-surface shadow-[1px_0_0_0_rgb(var(--border-default))] flex items-center justify-end pr-2">
                  <span className="text-xs font-medium text-on-muted">
                    {slotLabel}
                  </span>
                </div>
                {days.map((day) => {
                  const dateStr = format(day, "yyyy-MM-dd");
                  const entries =
                    entriesBySlotAndDate.get(`${dateStr}::${slot}`) ?? [];
                  const isPast = isBefore(day, today);
                  return (
                    <MealPlanCell
                      key={`${dateStr}-${slot}`}
                      date={dateStr}
                      slot={slot}
                      slotLabel={slotLabel}
                      entries={entries}
                      isPast={isPast}
                      canWrite={canWrite}
                      onAdd={onAddEntry}
                      onRemove={onRemoveEntry}
                      onCook={onCookEntry}
                      onEat={onEatEntry}
                      t={t}
                    />
                  );
                })}
              </Fragment>
            );
          })}

          {plan.daily_nutrition_summary.some(
            (day) => day.calories_kcal != null,
          ) && <KcalRow days={days} nutritionByDay={nutritionByDay} t={t} />}
        </div>
      </MealPlanScroller>
    </DndContext>
  );
}
