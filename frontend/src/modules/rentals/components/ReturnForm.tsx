import { useMemo, useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import {
  cn,
  Button,
  Checkbox,
  Input,
  LineRow,
  NativeSelect,
  extractApiError,
  extractApiErrorRows,
  formatDateInZone,
  useFormGuard,
  useOrganizationTimezone,
  useRecordOnPhone,
} from "@/module-sdk";

import {
  rentalsApi,
  type Booking,
  type ReturnRequest,
  type UnitSchema,
} from "../api/rentals";
import { useUnitNames } from "../hooks/useUnitNames";
import { CONDITION_KEYS } from "../lib/condition";
import { isoToWall, wallTimeToIso } from "../lib/datetime";
import { lateText } from "./BookingStateBadge";
import { CheckRow, ChecklistCard, ChecklistFooter } from "./ChecklistCard";
import { DateTimeField } from "./DateTimeField";
import { ReturnedUnits } from "./ReturnedUnits";

type UnitReturn = {
  condition: "GOOD" | "DAMAGED" | "NEEDS_REPAIR";
  note: string;
  serviceReason: string;
  serviceDate: string;
  serviceTime: string;
};

type ServiceConflict = {
  booking_id: string;
  line_id: string;
  borrower_name: string;
  starts_at: string;
  ends_at: string;
  item_id: string;
  item_name: string;
  /** Null for a unit returned damaged: its repair has no end to pull back. */
  suggested_until: string | null;
  free_units: {
    item_id: string;
    name: string;
    serial_number?: string | null;
  }[];
};

function conflictVars(conflict: ServiceConflict, timezone: string | undefined) {
  return {
    name: conflict.borrower_name,
    from: formatDateInZone(conflict.starts_at, timezone),
    to: formatDateInZone(conflict.ends_at, timezone),
  };
}

const BLANK_RETURN: UnitReturn = {
  condition: "GOOD",
  note: "",
  serviceReason: "",
  serviceDate: "",
  serviceTime: "",
};

/** Up to this many units a phone shows their fields without a press. */
const OPEN_UNITS = 3;

/** The hour a service day ends at until the reader says otherwise. */
const SERVICE_END_TIME = "16:00";

function allSelected(units: UnitSchema[]): Record<string, boolean> {
  return Object.fromEntries(units.map((unit) => [unit.id, true]));
}

function blankReturns(units: UnitSchema[]): Record<string, UnitReturn> {
  return Object.fromEntries(units.map((unit) => [unit.id, BLANK_RETURN]));
}

/** Nothing typed or chosen for this unit beyond the form's own defaults. */
function isBlankReturn(entry: UnitReturn | undefined): boolean {
  if (!entry) return true;
  return (
    entry.condition === BLANK_RETURN.condition &&
    !entry.note.trim() &&
    !entry.serviceReason.trim() &&
    !entry.serviceDate
  );
}

function conflictsOf(error: unknown): ServiceConflict[] {
  return (extractApiErrorRows(error, "conflicts") ?? []) as ServiceConflict[];
}

/** Taking the equipment back: the checklist of a booking that is out. */
export function ReturnForm({
  booking,
  onDone,
  onExtend,
  children,
}: {
  booking: Booking;
  onDone: () => void;
  onExtend: () => void;
  /** The steps after the equipment. */
  children?: ReactNode;
}) {
  const { t } = useTranslation("rentals");
  const names = useUnitNames();
  const timezone = useOrganizationTimezone();
  const allUnits = useMemo(
    () => booking.lines.flatMap((line) => line.units ?? []),
    [booking.lines],
  );
  const units = useMemo(
    () => allUnits.filter((unit) => unit.is_out !== false),
    [allUnits],
  );
  const goneUnits = useMemo(
    () => allUnits.filter((unit) => unit.is_out === false),
    [allUnits],
  );
  const [selected, setSelected] = useState(() => allSelected(units));
  const [state, setState] = useState(() => blankReturns(units));
  const [conflicts, setConflicts] = useState<ServiceConflict[]>([]);
  const [moveTo, setMoveTo] = useState<Record<string, string>>({});
  const [moveChecked, setMoveChecked] = useState<Record<string, boolean>>({});
  const [leaveLater, setLeaveLater] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = useMutation({
    mutationFn: (payload: ReturnRequest) =>
      rentalsApi.returnUnits(booking.id, payload),
    onSuccess: () => {
      // A partial return keeps the form for the units still out; what was typed for the
      // returned ones is saved, so clear it.
      setSelected(allSelected(units));
      setState(blankReturns(units));
      setConflicts([]);
      setLeaveLater(false);
      onDone();
    },
    onError: (failure: unknown) => {
      const found = conflictsOf(failure);
      if (found.length) {
        setConflicts(found);
        setMoveTo((current) => {
          const next = { ...current };
          for (const conflict of found) {
            next[conflict.booking_id] ??= conflict.free_units[0]?.item_id ?? "";
          }
          return next;
        });
        setMoveChecked((current) => {
          const next = { ...current };
          for (const conflict of found)
            next[conflict.booking_id] = conflict.free_units.length > 0;
          return next;
        });
        setError(null);
        return;
      }
      setError(extractApiError(failure, t("errors.generic")));
    },
  });

  // A unit can join the booking after the form was seeded (another scanner, a refetch);
  // it starts selected and blank like the rest.
  const isSelected = (unit: UnitSchema) => selected[unit.id] ?? true;
  const entryFor = (unit: UnitSchema) => state[unit.id] ?? BLANK_RETURN;

  function update(unitId: string, patch: Partial<UnitReturn>) {
    setState((current) => ({
      ...current,
      [unitId]: { ...(current[unitId] ?? BLANK_RETURN), ...patch },
    }));
  }

  function buildPayload(): ReturnRequest {
    const payload: ReturnRequest = {
      units: units.filter(isSelected).map((unit) => {
        const entry = entryFor(unit);
        return {
          unit_id: unit.id,
          condition: entry.condition,
          note: entry.note.trim() || undefined,
          service_reason:
            entry.condition === "NEEDS_REPAIR"
              ? entry.serviceReason.trim()
              : undefined,
          service_until:
            entry.condition === "NEEDS_REPAIR"
              ? wallTimeToIso(entry.serviceDate, entry.serviceTime, timezone)
              : undefined,
        };
      }),
      moves: conflicts
        .filter(
          (conflict) =>
            moveChecked[conflict.booking_id] && moveTo[conflict.booking_id],
        )
        .map((conflict) => ({
          line_id: conflict.line_id,
          from_item_id: conflict.item_id,
          to_item_id: moveTo[conflict.booking_id],
        })),
      leave_later_bookings: leaveLater || undefined,
    };
    return payload;
  }

  const holdsWork = units.some(
    (unit) => !isSelected(unit) || !isBlankReturn(entryFor(unit)),
  );
  useFormGuard(holdsWork, t("detail.guardName"));

  const comingBack = units.filter(isSelected);
  const ready =
    comingBack.length > 0 &&
    comingBack.every((unit) => {
      const entry = entryFor(unit);
      if (entry.condition !== "NEEDS_REPAIR") return true;
      return Boolean(
        entry.serviceReason.trim() && entry.serviceDate && entry.serviceTime,
      );
    });
  const partly = comingBack.length < units.length;
  const inRepair = conflicts.some(
    (conflict) => conflict.suggested_until === null,
  );

  const blocks = units.map((unit) => (
    <UnitReturnBlock
      key={unit.id}
      unit={unit}
      value={entryFor(unit)}
      selected={isSelected(unit)}
      defaultOpen={units.length <= OPEN_UNITS}
      onSelected={(value) =>
        setSelected((current) => ({ ...current, [unit.id]: value }))
      }
      onChange={(patch) => update(unit.id, patch)}
    />
  ));
  const outcome = (
    <>
      {conflicts.map((conflict) => (
        <div
          key={`${conflict.booking_id}-${conflict.item_id}`}
          role="alert"
          className="mx-4 my-3 flex flex-col gap-2 rounded-lg bg-amber-50 p-3 text-sm text-on-warning"
        >
          <span className="font-semibold">
            {conflict.suggested_until === null
              ? t("detail.repairConflict", conflictVars(conflict, timezone))
              : t("detail.blockConflict", conflictVars(conflict, timezone))}
          </span>
          {conflict.free_units.length ? (
            <>
              <label className="flex min-h-touch md:min-h-10 items-center gap-2.5">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-primary-600"
                  checked={moveChecked[conflict.booking_id] ?? false}
                  onChange={(event) =>
                    setMoveChecked((current) => ({
                      ...current,
                      [conflict.booking_id]: event.target.checked,
                    }))
                  }
                />
                {t("detail.moveBooking", { name: conflict.borrower_name })}
              </label>
              <NativeSelect
                label={t("detail.moveTo")}
                value={moveTo[conflict.booking_id] ?? ""}
                onChange={(event) =>
                  setMoveTo((current) => ({
                    ...current,
                    [conflict.booking_id]: event.target.value,
                  }))
                }
              >
                {conflict.free_units.map((unit) => (
                  <option key={unit.item_id} value={unit.item_id}>
                    {names.label(unit.item_id, unit)}
                  </option>
                ))}
              </NativeSelect>
            </>
          ) : (
            <span className="text-xs">{t("detail.noFreeUnit")}</span>
          )}
          {conflict.suggested_until === null ? null : (
            <EndBlockBefore
              until={conflict.suggested_until}
              timezone={timezone}
              onPick={(end) => {
                const unit = units.find(
                  (candidate) => candidate.item_id === conflict.item_id,
                );
                if (!unit) return;
                update(unit.id, {
                  serviceDate: end.date,
                  serviceTime: end.time,
                });
                setConflicts([]);
              }}
            />
          )}
        </div>
      ))}
      {inRepair ? (
        <div className="mx-4 my-3">
          <Checkbox
            className="h-5 w-5"
            checked={leaveLater}
            onChange={(event) => setLeaveLater(event.target.checked)}
            label={<span className="text-sm">{t("detail.returnAnyway")}</span>}
          />
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mx-4 my-3 text-sm text-on-danger">
          {error}
        </p>
      ) : null}
    </>
  );
  const total = booking.returned_count + booking.outstanding_count;
  return (
    <ChecklistCard
      testId="booking-return"
      title={t("detail.returnTitle")}
      tone={booking.is_late ? "late" : "due"}
      aside={
        booking.is_late && booking.late_minutes ? (
          <span className="text-sm text-on-danger max-md:hidden">
            {lateText(booking.late_minutes, t)}
          </span>
        ) : null
      }
    >
      <CheckRow
        testId="booking-equipment"
        done={false}
        title={t("checklist.equipment")}
        note={
          goneUnits.length
            ? `${t("detail.partlyReturned")}: ${t("detail.returnedOf", {
                returned: booking.returned_count,
                total,
              })}`
            : t("checklist.equipmentNote")
        }
        actions={
          <Button
            type="button"
            variant="ghost"
            onClick={() => setSelected(allSelected(units))}
          >
            {t("detail.selectAll")}
          </Button>
        }
      >
        <ReturnedUnits units={goneUnits} />
        <div className="flex flex-col md:gap-2 max-md:divide-y max-md:divide-border">
          {blocks}
        </div>
      </CheckRow>
      {children}
      {/* Beside the button that answered with them. */}
      <div className="empty:hidden">{outcome}</div>
      <ChecklistFooter
        next={{
          label: partly
            ? t("detail.returnSelected", { count: comingBack.length })
            : t("detail.confirmReturn"),
          disabled: !ready,
          isLoading: submit.isPending,
          onClick: () => submit.mutate(buildPayload()),
        }}
        second={
          booking.can_extend
            ? { label: t("detail.extend"), onClick: onExtend }
            : undefined
        }
      />
    </ChecklistCard>
  );
}

function EndBlockBefore({
  until,
  timezone,
  onPick,
}: {
  until: string;
  timezone: string | undefined;
  onPick: (end: { date: string; time: string }) => void;
}) {
  const { t } = useTranslation("rentals");
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => onPick(isoToWall(until, timezone))}
    >
      {t("detail.endBlockBefore", {
        date: formatDateInZone(until, timezone),
      })}
    </Button>
  );
}

function UnitReturnBlock({
  unit,
  value,
  selected,
  defaultOpen,
  onSelected,
  onChange,
}: {
  unit: UnitSchema;
  value: UnitReturn;
  selected: boolean;
  /** Whether a phone shows the unit's fields at once. */
  defaultOpen: boolean;
  onSelected: (value: boolean) => void;
  onChange: (patch: Partial<UnitReturn>) => void;
}) {
  const { t } = useTranslation("rentals");
  const names = useUnitNames();
  const onPhone = useRecordOnPhone();
  const name = names.label(unit.item_id, { ...unit, name: unit.item_name });
  const conditions = (
    <div className="flex flex-wrap gap-1.5 max-md:flex-col">
      {(["GOOD", "DAMAGED", "NEEDS_REPAIR"] as const).map((condition) => {
        const active = value.condition === condition;
        return (
          <Button
            key={condition}
            type="button"
            size="content"
            variant={active ? "primary" : "outline"}
            aria-pressed={active}
            className={cn(
              "hit-y min-h-control py-1 leading-tight md:min-h-10",
              active &&
                condition === "NEEDS_REPAIR" &&
                "border-amber-200 bg-amber-100 text-on-warning hover:bg-amber-200",
            )}
            onClick={() => onChange({ condition })}
          >
            {t(CONDITION_KEYS[condition])}
          </Button>
        );
      })}
    </div>
  );
  const details = (
    <>
      {value.condition === "NEEDS_REPAIR" ? (
        <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-1">
            <Input
              label={t("detail.whatHappened")}
              value={value.serviceReason}
              onChange={(event) =>
                onChange({ serviceReason: event.target.value })
              }
              required
            />
          </div>
          <div className="sm:col-span-2">
            <DateTimeField
              id={`service-${unit.id}`}
              label={t("detail.unavailableUntil")}
              date={value.serviceDate}
              time={value.serviceTime}
              onDateChange={(date) =>
                // The time is offered once there is a day, and goes with it.
                onChange({
                  serviceDate: date,
                  serviceTime: date
                    ? value.serviceTime || SERVICE_END_TIME
                    : "",
                })
              }
              onTimeChange={(time) => onChange({ serviceTime: time })}
            />
          </div>
        </div>
      ) : (
        <Input
          label={t("detail.note")}
          value={value.note}
          onChange={(event) => onChange({ note: event.target.value })}
        />
      )}
    </>
  );

  if (onPhone) {
    const said =
      value.condition === "NEEDS_REPAIR" ? value.serviceReason : value.note;
    return (
      <LineRow
        testId="booking-return-unit"
        defaultOpen={defaultOpen}
        lead={
          <Checkbox
            touchTarget
            className="h-5 w-5"
            aria-label={name}
            checked={selected}
            onChange={(event) => onSelected(event.target.checked)}
          />
        }
        name={name}
        detail={
          selected
            ? [t(CONDITION_KEYS[value.condition]), said.trim()]
                .filter(Boolean)
                .join(" · ")
            : t("detail.staysOut")
        }
      >
        {selected ? (
          <>
            {conditions}
            {details}
          </>
        ) : null}
      </LineRow>
    );
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <div className="min-w-0 flex-1 basis-56 text-sm font-semibold">
          <Checkbox
            className="h-5 w-5"
            checked={selected}
            onChange={(event) => onSelected(event.target.checked)}
            label={<span>{name}</span>}
          />
        </div>
        {selected ? (
          conditions
        ) : (
          <span className="text-xs text-on-muted">{t("detail.staysOut")}</span>
        )}
      </div>
      {selected ? details : null}
    </div>
  );
}
