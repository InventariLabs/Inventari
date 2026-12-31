import { useEffect, useRef, useState } from "react";
import { format, isBefore, isSameDay, startOfToday } from "date-fns";
import {
  ArrowRightLeft,
  CheckCircle,
  ChefHat,
  Plus,
  Utensils,
  X,
} from "lucide-react";
import { ActionMenu, type ActionMenuAction } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/Button";
import { NativeSelect } from "@/components/ui/NativeSelect";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { useHasPermission } from "@/hooks/useHasPermission";
import { cn } from "@/lib/utils";
import { useMealSlotDrop } from "@/modules/recipes/hooks/useMealSlotDrop";
import { EntryKindIcon, entryAmount, entryName } from "./mealPlanEntry";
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
  onEat: (entryId: string) => void;
  onMove: (entryId: string, date: string, slot: MealSlot) => void;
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
  onEat,
  onMove,
  t,
}: MealPlanDayListProps) {
  const today = startOfToday();
  const [moving, setMoving] = useState<MealPlanEntry | null>(null);

  // A plan opens on today. When today leads the plan it is in view already,
  // and what stands above the days stays in view with it.
  const todayRef = useRef<HTMLElement>(null);
  const todayLeads = days.length > 0 && isSameDay(days[0], today);
  const scrollsToToday = useRef(!todayLeads);
  useEffect(() => {
    if (!scrollsToToday.current) return;
    // A frame later the page's title, set by its own effect, has taken its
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
            <h2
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
            </h2>
            {slots.map((slot) => (
              <MealRow
                key={slot}
                date={date}
                slot={slot}
                slotLabel={slotLabelOf(slot)}
                entries={entriesOf(date, slot)}
                isPast={isBefore(day, today)}
                canWrite={canWrite}
                onAdd={onAdd}
                onRemove={onRemove}
                onCook={onCook}
                onEat={onEat}
                onStartMove={setMoving}
                t={t}
              />
            ))}
          </section>
        );
      })}
      {moving && (
        <MoveSheet
          entry={moving}
          days={days.filter((day) => !isBefore(day, today))}
          slots={slots}
          slotLabelOf={slotLabelOf}
          onMove={onMove}
          onClose={() => setMoving(null)}
          t={t}
        />
      )}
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
  onAdd,
  onRemove,
  onCook,
  onEat,
  onStartMove,
  t,
}: {
  date: string;
  slot: MealSlot;
  slotLabel: string;
  entries: MealPlanEntry[];
  isPast: boolean;
  canWrite: boolean;
  onAdd: (date: string, slot: MealSlot) => void;
  onRemove: (entryId: string) => void;
  onCook: (entryId: string) => void;
  onEat: (entryId: string) => void;
  onStartMove: (entry: MealPlanEntry) => void;
  t: Translate;
}) {
  const { locked, addLabel } = useMealSlotDrop({
    date,
    slot,
    slotLabel,
    isPast,
    canWrite,
    t,
  });
  return (
    <div
      data-testid="meal-row"
      className="relative flex items-start border-t border-border pl-3 last:rounded-b-2xl"
    >
      <p className="flex min-h-touch w-[5.25rem] shrink-0 items-center break-words pr-2 text-xs text-on-secondary">
        {slotLabel}
      </p>
      <div className="min-w-0 flex-1">
        {entries.map((entry) => (
          <DishLine
            key={entry.id}
            entry={entry}
            isPast={isPast}
            canWrite={canWrite}
            onAddHere={locked ? undefined : () => onAdd(date, slot)}
            onRemove={onRemove}
            onCook={onCook}
            onEat={onEat}
            onStartMove={onStartMove}
            t={t}
          />
        ))}
      </div>
      {!locked && entries.length === 0 && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={addLabel}
          title={addLabel}
          onClick={() => onAdd(date, slot)}
          // An empty meal has nothing else to tap: its whole row adds.
          className="static shrink-0 text-on-muted after:absolute after:inset-0"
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
  const amount = entryAmount(entry, t);
  if (!amount) return null;
  const notCooked =
    entry.kind !== "product" &&
    isPast &&
    !entry.is_completed &&
    !entry.picking_open;
  return (
    <span className="block text-xs text-on-muted">
      {amount}
      {entry.picking_open && (
        <>
          {" · "}
          <span className="font-medium text-on-warning">
            {t("recipes:picking.unfinished")}
          </span>
        </>
      )}
      {notCooked && (
        <>
          {" · "}
          <span>{t("recipes:meal_planner.not_cooked")}</span>
        </>
      )}
    </span>
  );
}

/** What can be done with one dish, for the account and the day it stands on. */
function useDishActions({
  entry,
  isPast,
  canWrite,
  onAddHere,
  onRemove,
  onCook,
  onEat,
  onStartMove,
  t,
}: DishLineProps): ActionMenuAction[] {
  // Cooking and eating check `recipes:consume`, not the plan's `recipes:write`.
  const canConsume = useHasPermission("recipes:consume");
  if (!canWrite) return [];
  const isProduct = entry.kind === "product";
  const canChange = !isPast && !entry.is_completed;
  // An open picking is finished from its dish, past or cooked alike.
  const cooks =
    canConsume &&
    !isProduct &&
    entry.kind !== "note" &&
    (canChange || entry.picking_open);
  const actions: ActionMenuAction[] = [];
  if (cooks) {
    actions.push({
      id: "cook",
      label: t(
        entry.picking_open
          ? "recipes:picking.resume"
          : "recipes:meal_planner.cook_now",
      ),
      icon: <ChefHat size={16} aria-hidden="true" />,
      onSelect: () => onCook(entry.id),
    });
  }
  if (canConsume && isProduct && !entry.is_completed) {
    actions.push({
      id: "eat",
      label: t("recipes:meal_planner.eaten"),
      icon: <Utensils size={16} aria-hidden="true" />,
      onSelect: () => onEat(entry.id),
    });
  }
  if (onAddHere) {
    actions.push({
      id: "add",
      label: t("recipes:meal_planner.add_here"),
      icon: <Plus size={16} aria-hidden="true" />,
      onSelect: onAddHere,
    });
  }
  if (canChange) {
    actions.push(
      {
        id: "move",
        label: t("recipes:meal_planner.move"),
        icon: <ArrowRightLeft size={16} aria-hidden="true" />,
        onSelect: () => onStartMove(entry),
      },
      {
        id: "remove",
        label: t("common:actions.remove"),
        icon: <X size={16} aria-hidden="true" />,
        destructive: true,
        onSelect: () => onRemove(entry.id),
      },
    );
  }
  return actions;
}

interface DishLineProps {
  entry: MealPlanEntry;
  isPast: boolean;
  canWrite: boolean;
  /** Adds beside this dish; absent where the meal takes nothing more. */
  onAddHere?: () => void;
  onRemove: (entryId: string) => void;
  onCook: (entryId: string) => void;
  onEat: (entryId: string) => void;
  onStartMove: (entry: MealPlanEntry) => void;
  t: Translate;
}

function DishLine(props: DishLineProps) {
  const { entry, isPast, t } = props;
  const actions = useDishActions(props);
  const name = entryName(entry);

  return (
    <div className="flex min-h-touch items-center gap-2 py-1">
      <EntryKindIcon entry={entry} t={t} />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-medium leading-tight text-on">
          {name}
        </span>
        <DishState entry={entry} isPast={isPast} t={t} />
      </span>
      {entry.is_completed && (
        <CheckCircle
          size={16}
          className="shrink-0 text-accent"
          aria-label={t(
            entry.kind === "product"
              ? "recipes:meal_planner.eaten"
              : "recipes:meal_planner.completed",
          )}
        />
      )}
      {actions.length > 0 ? (
        // The calendar gives the keyboard back its place by this name after a
        // move (see MealPlanCalendar's entryToRefocus).
        <span data-entry-handle={entry.id} className="shrink-0">
          <ActionMenu
            label={t("recipes:meal_planner.dish_actions_named", { name })}
            actions={actions}
            presentation="sheet"
          />
        </span>
      ) : (
        <span className="w-3 shrink-0" />
      )}
    </div>
  );
}

/** Another day or meal for a dish, where there is nothing to drag it across. */
function MoveSheet({
  entry,
  days,
  slots,
  slotLabelOf,
  onMove,
  onClose,
  t,
}: {
  entry: MealPlanEntry;
  days: Date[];
  slots: MealSlot[];
  slotLabelOf: (slot: MealSlot) => string;
  onMove: (entryId: string, date: string, slot: MealSlot) => void;
  onClose: () => void;
  t: Translate;
}) {
  const [date, setDate] = useState<string>(entry.date);
  const [slot, setSlot] = useState<MealSlot>(entry.slot);
  const title = t("recipes:meal_planner.move_named", {
    name: entryName(entry),
  });
  const dayName = new Intl.DateTimeFormat(formatLocale(), {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return (
    <Sheet open onClose={onClose} aria-label={title}>
      <SheetHeader title={title} onClose={onClose} />
      <SheetBody className="flex flex-col gap-3 p-4">
        <NativeSelect
          label={t("recipes:meal_planner.date")}
          value={date}
          onChange={(e) => setDate(e.target.value)}
        >
          {days.map((day) => {
            const value = format(day, "yyyy-MM-dd");
            return (
              <option key={value} value={value}>
                {dayName.format(day)}
              </option>
            );
          })}
        </NativeSelect>
        <NativeSelect
          label={t("recipes:meal_planner.meal")}
          value={slot}
          onChange={(e) => setSlot(e.target.value as MealSlot)}
        >
          {slots.map((value) => (
            <option key={value} value={value}>
              {slotLabelOf(value)}
            </option>
          ))}
        </NativeSelect>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button variant="outline" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          <Button
            disabled={date === entry.date && slot === entry.slot}
            onClick={() => {
              onMove(entry.id, date, slot);
              onClose();
            }}
          >
            {t("recipes:meal_planner.move")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
