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

interface MealPlanCalendarProps {
  plan: MealPlan;
  /** Whether the reader may change the plan; threaded to every cell. */
  canWrite?: boolean;
  onAddEntry: (date: string, slot: MealSlot) => void;
  onRemoveEntry: (entryId: string) => void;
  onCookEntry: (entryId: string) => void;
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

export function MealPlanCalendar({
  plan,
  canWrite = true,
  onAddEntry,
  onRemoveEntry,
  onCookEntry,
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
    const handle = document.querySelector<HTMLElement>(
      `[data-entry-handle="${entryToRefocus.id}"]`,
    );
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
    const entryId = String(active.id);
    const entry = plan.entries.find((candidate) => candidate.id === entryId);
    onMoveEntry(entryId, overData.date, overData.slot);
    // Only a move to another cell remounts the card; a drop in place keeps the
    // focus.
    if (
      entry &&
      (entry.date !== overData.date || entry.slot !== overData.slot)
    ) {
      setEntryToRefocus({
        id: entryId,
        date: overData.date,
        slot: overData.slot,
      });
    }
  }

  if (isNarrow) {
    return (
      <DndContext
        sensors={sensors}
        onDragEnd={handleDragEnd}
        accessibility={dndA11y}
      >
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
          t={t}
        />
      </DndContext>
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
                      t={t}
                    />
                  );
                })}
              </Fragment>
            );
          })}
        </div>
      </MealPlanScroller>
    </DndContext>
  );
}
