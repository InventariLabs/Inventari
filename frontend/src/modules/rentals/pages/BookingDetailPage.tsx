import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import {
  CalendarClock,
  PackageCheck,
  Printer,
  RotateCcw,
  XCircle,
} from "lucide-react";

import {
  ActionBar,
  BreakableEmail,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  FieldRows,
  Input,
  LineRow,
  LoadingSpinner,
  QueryError,
  RecordNotFound,
  NativeSelect,
  PHONE_QUERY,
  PageActions,
  type PageAction,
  ReadOnlyNotice,
  RecordFrame,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  StatStrip,
  buttonVariants,
  downloadBlob,
  extractApiError,
  extractApiErrorRows,
  formatDateInZone,
  isNotFoundError,
  formatDateTime,
  useCanWrite,
  useFormGuard,
  useMediaQuery,
  useModulePageHeader,
  useOrganizationTimezone,
  useRecordOnPhone,
  StaleRecordNotice,
} from "@/module-sdk";

import {
  rentalsApi,
  type Booking,
  type ReturnRequest,
  type UnitSchema,
} from "../api/rentals";
import { BookingStateBadge } from "../components/BookingStateBadge";
import { ChargesCard } from "../components/ChargesCard";
import { DateTimeField } from "../components/DateTimeField";
import { LateFeeRow } from "../components/LateFeeRow";
import { PapersCard } from "../components/PapersCard";
import { useBooking, useCancelBooking } from "../hooks/useRentals";
import { useUnitNames } from "../hooks/useUnitNames";
import { isoToWall, wallTimeToIso } from "../lib/datetime";
import { useMoney } from "../lib/money";
import { moneyEventText } from "../lib/moneyHistory";
import { queryKeys } from "../queryKeys";

export default function BookingDetailPage() {
  const { t } = useTranslation("rentals");
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("rentals");
  const booking = useBooking(id);
  const onPhone = useRecordOnPhone();

  const found = Boolean(booking.data);
  useEffect(() => {
    // A booking on screen writes the header itself, with its actions.
    if (!found) setHeader({ title: t("detail.title"), backTo: "/rentals" });
  }, [setHeader, t, found]);

  if (booking.isPending || booking.isLoading) return <LoadingSpinner />;
  if (booking.isError && !isNotFoundError(booking.error) && !booking.data) {
    return (
      <QueryError
        error={booking.error}
        onRetry={() => void booking.refetch()}
      />
    );
  }
  if (!booking.data) {
    return (
      <RecordNotFound title={t("detail.notFound")} backTo="/rentals/bookings" />
    );
  }
  const data = booking.data;
  // Only a priced booking has money and papers to show.
  const money = data.charges ? (
    <>
      <ChargesCard booking={data} charges={data.charges} canWrite={canWrite} />
      <PapersCard booking={data} charges={data.charges} canWrite={canWrite} />
    </>
  ) : null;

  return (
    <div className="flex flex-col gap-3.5 md:gap-5">
      <ReadOnlyNotice module="rentals" />
      <StaleRecordNotice
        error={booking.error}
        onRetry={() => void booking.refetch()}
      />
      <div className="flex flex-wrap items-start gap-3.5 md:gap-5 max-md:gap-4">
        <div className="flex min-w-0 flex-[999_1_480px] flex-col gap-3.5 md:gap-5 max-md:gap-4">
          <BookingHeader booking={data} canWrite={canWrite} />
          {data.status === "PICKED_UP" && canWrite ? (
            <ReturnForm
              booking={data}
              onDone={() => {
                void qc.invalidateQueries({ queryKey: queryKeys.rentals.all });
              }}
            />
          ) : null}
          {onPhone ? null : money}
        </div>
        <aside className="min-w-0 flex-1 basis-72">
          <BookingFacts booking={data} money={onPhone ? money : null} />
        </aside>
      </div>
    </div>
  );
}

function BookingHeader({
  booking,
  canWrite,
}: {
  booking: Booking;
  canWrite: boolean;
}) {
  const { t } = useTranslation("rentals");
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [extendOpen, setExtendOpen] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const cancel = useCancelBooking();
  const { setHeader } = useModulePageHeader();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const { print, printing, printFailed } = useBookingPrint(booking.id);

  useEffect(() => {
    setHeader({
      title: t("detail.title"),
      backTo: "/rentals",
      actions: isPhone ? (
        <PageActions
          actions={phoneActions(t, booking, canWrite, {
            print: (kind) => void print(kind),
            printing,
            extend: () => setExtendOpen(true),
            cancel: () => setConfirmCancel(true),
          })}
        />
      ) : undefined,
    });
  }, [setHeader, t, isPhone, booking, canWrite, print, printing]);

  return (
    <header className="flex flex-wrap items-center gap-3">
      {/* The basis makes the buttons wrap under the title on a narrow screen instead
          of squeezing it to a word per line. */}
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="m-0 break-words text-lg md:text-xl font-semibold">
          {booking.borrower_name}
        </h2>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <BookingStateBadge
            status={booking.status}
            isLate={booking.is_late}
            lateMinutes={booking.late_minutes}
          />
        </div>
      </div>
      {/* On a phone these are the page header's actions. */}
      <div className="flex flex-wrap items-center gap-2 max-md:hidden">
        <PrintButtons booking={booking} print={print} printing={printing} />
        {booking.can_extend && canWrite ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => setExtendOpen(true)}
          >
            {t("detail.extend")}
          </Button>
        ) : null}
        {canWrite &&
        (booking.status === "RETURNED" || booking.status === "CANCELLED") ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => navigate(`/rentals/bookings/new?from=${booking.id}`)}
          >
            <RotateCcw className="mr-1.5 h-4 w-4" />
            {t("detail.bookAgain")}
          </Button>
        ) : null}
        {booking.can_cancel && canWrite ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => setConfirmCancel(true)}
          >
            {t("detail.cancel")}
          </Button>
        ) : null}
        {booking.can_pickup && canWrite ? (
          <Link
            to={`/rentals/bookings/${booking.id}/pickup`}
            className={buttonVariants({ variant: "primary" })}
          >
            {t("detail.handOut")}
          </Link>
        ) : null}
      </div>
      {printFailed ? (
        <span role="alert" className="text-sm text-on-danger">
          {t("detail.printFailed")}
        </span>
      ) : null}
      {/* Once its window has ended a reservation cannot be handed out; without a
          word the missing button reads as a fault. */}
      {booking.status === "RESERVED" && !booking.can_pickup ? (
        <p className="m-0 basis-full rounded-lg bg-amber-50 p-3 text-sm text-on-warning">
          {canWrite
            ? t("detail.windowPassed")
            : t("detail.windowPassedReadOnly")}
        </p>
      ) : null}
      {extendOpen ? (
        <ExtendSheet
          booking={booking}
          onClose={() => setExtendOpen(false)}
          onDone={async () => {
            setExtendOpen(false);
            await qc.invalidateQueries({ queryKey: queryKeys.rentals.all });
          }}
        />
      ) : null}
      <ConfirmDialog
        open={confirmCancel}
        title={t("detail.cancelConfirmTitle")}
        message={t("detail.cancelConfirmMessage")}
        confirmLabel={t("detail.cancel")}
        cancelLabel={t("detail.keepBooking")}
        variant="warning"
        onConfirm={() =>
          cancel.mutateAsync(booking.id).then(() => navigate("/rentals"))
        }
        onCancel={() => setConfirmCancel(false)}
      />
    </header>
  );
}

type PrintKind = "pick" | "handover";

function useBookingPrint(bookingId: string) {
  const { i18n } = useTranslation("rentals");
  const [printFailed, setPrintFailed] = useState(false);
  const [printing, setPrinting] = useState<PrintKind | null>(null);
  const lang = i18n.language;
  const print = useCallback(
    async (kind: PrintKind) => {
      setPrintFailed(false);
      setPrinting(kind);
      try {
        const blob =
          kind === "pick"
            ? await rentalsApi.pickList(bookingId, lang)
            : await rentalsApi.handoverSheet(bookingId, lang);
        downloadBlob(
          blob,
          `${kind === "pick" ? "pick-list" : "handover"}-${bookingId.slice(0, 8)}.pdf`,
        );
      } catch {
        setPrintFailed(true);
      } finally {
        setPrinting(null);
      }
    },
    [bookingId, lang],
  );
  return { print, printing, printFailed };
}

/** The sheet the booking's state calls for, if any. */
function printKindOf(booking: Booking): PrintKind | null {
  if (booking.status === "RESERVED") return "pick";
  const out = booking.status === "PICKED_UP" || booking.status === "RETURNED";
  return out ? "handover" : null;
}

/**
 * A reservation is handed out, with the packing list beside it; once its window has
 * passed it is extended first.
 */
function phoneActions(
  t: TFunction<"rentals">,
  booking: Booking,
  canWrite: boolean,
  on: {
    print: (kind: PrintKind) => void;
    printing: PrintKind | null;
    extend: () => void;
    cancel: () => void;
  },
): PageAction[] {
  const actions: PageAction[] = [];
  const kind = printKindOf(booking);
  const canHandOut = canWrite && booking.can_pickup;
  const canExtend = canWrite && booking.can_extend;
  const ended = booking.status === "RETURNED" || booking.status === "CANCELLED";
  if (kind) {
    actions.push({
      id: "print",
      label:
        kind === "pick" ? t("detail.printPickList") : t("detail.printHandover"),
      icon: <Printer size={16} />,
      role: canHandOut ? "second" : undefined,
      isLoading: on.printing === kind,
      onSelect: () => on.print(kind),
    });
  }
  if (canExtend) {
    const overdue = booking.status === "RESERVED" && !booking.can_pickup;
    actions.push({
      id: "extend",
      label: t("detail.extend"),
      icon: <CalendarClock size={16} />,
      role: overdue ? "next" : undefined,
      onSelect: on.extend,
    });
  }
  if (canWrite && ended) {
    actions.push({
      id: "bookAgain",
      label: t("detail.bookAgain"),
      icon: <RotateCcw size={16} />,
      to: `/rentals/bookings/new?from=${booking.id}`,
    });
  }
  if (canWrite && booking.can_cancel) {
    actions.push({
      id: "cancel",
      label: t("detail.cancel"),
      icon: <XCircle size={16} />,
      destructive: true,
      onSelect: on.cancel,
    });
  }
  if (canHandOut) {
    actions.push({
      id: "handOut",
      label: t("detail.handOut"),
      menuIcon: <PackageCheck size={16} />,
      role: "next",
      to: `/rentals/bookings/${booking.id}/pickup`,
    });
  }
  return actions;
}

function PrintButtons({
  booking,
  print,
  printing,
}: {
  booking: Booking;
  print: (kind: PrintKind) => Promise<void>;
  printing: PrintKind | null;
}) {
  const { t } = useTranslation("rentals");
  const kind = printKindOf(booking);
  if (!kind) return null;
  return (
    <Button
      type="button"
      variant="outline"
      isLoading={printing === kind}
      onClick={() => void print(kind)}
    >
      <Printer className="mr-1.5 h-4 w-4" />
      {kind === "pick" ? t("detail.printPickList") : t("detail.printHandover")}
    </Button>
  );
}

function ExtendSheet({
  booking,
  onClose,
  onDone,
}: {
  booking: Booking;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation("rentals");
  const timezone = useOrganizationTimezone();
  const initial = isoToWall(booking.ends_at, timezone);
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [error, setError] = useState<string | null>(null);
  const extend = useMutation({
    mutationFn: () =>
      rentalsApi.extend(booking.id, wallTimeToIso(date, time, timezone)),
    onSuccess: () => void onDone(),
    onError: (failure: unknown) => {
      setError(
        extractApiErrorRows(failure, "conflicts")?.length
          ? t("detail.extendBlocked")
          : extractApiError(failure, t("errors.generic")),
      );
    },
  });
  return (
    <Sheet open onClose={onClose} maxWidth="lg" aria-label={t("detail.extend")}>
      <SheetHeader title={t("detail.extend")} onClose={onClose} />
      <SheetBody className="p-5">
        <div className="flex flex-col gap-3">
          <DateTimeField
            id="extend-end"
            label={t("form.return")}
            date={date}
            time={time}
            onDateChange={setDate}
            onTimeChange={setTime}
          />
          {booking.charges?.manual_total != null ? (
            <p className="m-0 text-sm text-on-warning">
              {t("detail.extendReprices")}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="m-0 text-sm text-on-danger">
              {error}
            </p>
          ) : null}
        </div>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("form.cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            isLoading={extend.isPending}
            onClick={() => extend.mutate()}
          >
            {t("detail.extendSave")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}

const CONDITION_KEYS = {
  GOOD: "detail.condition.good",
  DAMAGED: "detail.condition.damaged",
  NEEDS_REPAIR: "detail.condition.needs_repair",
} as const;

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

function ReturnForm({
  booking,
  onDone,
}: {
  booking: Booking;
  onDone: () => void;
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
  const onPhone = useRecordOnPhone();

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
          className="m-4 flex flex-col gap-2 rounded-lg bg-amber-50 p-3 text-sm text-on-warning"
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
        <div className="mx-4 mb-2">
          <Checkbox
            className="h-5 w-5"
            checked={leaveLater}
            onChange={(event) => setLeaveLater(event.target.checked)}
            label={<span className="text-sm">{t("detail.returnAnyway")}</span>}
          />
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mx-4 mb-2 mt-0 text-sm text-on-danger">
          {error}
        </p>
      ) : null}
    </>
  );
  const buttons = (
    <ReturnButtons
      label={
        partly
          ? t("detail.returnSelected", { count: comingBack.length })
          : t("detail.confirmReturn")
      }
      ready={ready}
      pending={submit.isPending}
      onConfirm={() => submit.mutate(buildPayload())}
      onSelectAll={() => setSelected(allSelected(units))}
    />
  );

  if (onPhone) {
    return (
      <RecordFrame title={t("detail.returnTitle")} data-testid="booking-return">
        {goneUnits.map((unit) => (
          <LineRow
            key={unit.id}
            testId="booking-returned-unit"
            name={names.label(unit.item_id, { ...unit, name: unit.item_name })}
            detail={[
              t("detail.alreadyReturned"),
              unit.condition && t(CONDITION_KEYS[unit.condition]),
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        ))}
        {blocks}
        <div className="-mx-4 empty:hidden">{outcome}</div>
        <LateFeeRow booking={booking} canWrite />
        {buttons}
      </RecordFrame>
    );
  }

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface-card">
      <h2 className="border-b border-border px-4 py-3.5 text-sm md:text-base font-semibold">
        {t("detail.returnTitle")}
      </h2>
      {goneUnits.length ? (
        <div className="border-b border-border px-4 py-3 text-sm text-on-muted">
          <span className="block font-semibold">
            {t("detail.alreadyReturned")}
          </span>
          {goneUnits.map((unit) => (
            <span key={unit.id} className="block">
              {names.label(unit.item_id, { ...unit, name: unit.item_name })}
              {unit.condition ? ` · ${t(CONDITION_KEYS[unit.condition])}` : ""}
            </span>
          ))}
        </div>
      ) : null}
      <div className="flex flex-col">{blocks}</div>
      {outcome}
      <LateFeeRow
        booking={booking}
        canWrite
        className="border-t border-border"
      />
      {buttons}
    </section>
  );
}

/** The return form's buttons; on a phone, the bar at the bottom. */
function ReturnButtons({
  label,
  ready,
  pending,
  onConfirm,
  onSelectAll,
}: {
  label: string;
  ready: boolean;
  pending: boolean;
  onConfirm: () => void;
  onSelectAll: () => void;
}) {
  const { t } = useTranslation("rentals");
  if (useMediaQuery(PHONE_QUERY)) {
    return (
      <ActionBar
        next={{
          label,
          disabled: !ready,
          isLoading: pending,
          onClick: onConfirm,
        }}
        second={{ label: t("detail.selectAll"), onClick: onSelectAll }}
      />
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border p-4">
      <Button type="button" variant="ghost" onClick={onSelectAll}>
        {t("detail.selectAll")}
      </Button>
      <Button
        type="button"
        variant="primary"
        disabled={!ready}
        isLoading={pending}
        onClick={onConfirm}
      >
        {label}
      </Button>
    </div>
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
  onSelected,
  onChange,
}: {
  unit: UnitSchema;
  value: UnitReturn;
  selected: boolean;
  onSelected: (value: boolean) => void;
  onChange: (patch: Partial<UnitReturn>) => void;
}) {
  const { t } = useTranslation("rentals");
  const names = useUnitNames();
  const onPhone = useRecordOnPhone();
  const name = names.label(unit.item_id, { ...unit, name: unit.item_name });
  const controls = (
    <>
      <div className="flex flex-wrap gap-1.5">
        {(["GOOD", "DAMAGED", "NEEDS_REPAIR"] as const).map((condition) => {
          const active = value.condition === condition;
          return (
            <Button
              key={condition}
              type="button"
              variant={active ? "primary" : "outline"}
              aria-pressed={active}
              className={
                active && condition === "NEEDS_REPAIR"
                  ? "rounded-full border-amber-200 bg-amber-100 text-on-warning hover:bg-amber-200"
                  : "rounded-full"
              }
              onClick={() => onChange({ condition })}
            >
              {t(CONDITION_KEYS[condition])}
            </Button>
          );
        })}
      </div>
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
        {selected ? controls : null}
      </LineRow>
    );
  }

  return (
    <div className="flex flex-col gap-2.5 border-b border-border p-4 last:border-b-0">
      <div className="text-sm font-semibold">
        <Checkbox
          className="h-5 w-5"
          checked={selected}
          onChange={(event) => onSelected(event.target.checked)}
          label={<span>{name}</span>}
        />
      </div>
      {selected ? (
        controls
      ) : (
        <span className="text-xs text-on-muted">{t("detail.staysOut")}</span>
      )}
    </div>
  );
}

type UnitNames = ReturnType<typeof useUnitNames>;
type BookingLine = Booking["lines"][number];

/** The unit a line books, or its model when any unit will do. */
function lineName(
  line: BookingLine,
  t: TFunction<"rentals">,
  names: UnitNames,
): string {
  return line.item_id
    ? names.label(line.item_id, {
        ...line.units?.[0],
        name: line.item_name ?? "",
      })
    : `${line.model} (${t("detail.anyUnit")})`;
}

/** The units given to a line booked by its model. */
function assignedUnits(line: BookingLine, names: UnitNames): string {
  if (line.item_id !== null) return "";
  return (line.units ?? [])
    .map((unit) => names.label(unit.item_id, { ...unit, name: unit.item_name }))
    .join(", ");
}

/** The booking's facts, equipment and history on a phone, a frame for each. */
function BookingFactsPhone({
  booking,
  money,
}: {
  booking: Booking;
  money: React.ReactNode;
}) {
  const { t } = useTranslation("rentals");
  const amountOf = useBookingAmount(booking);
  const names = useUnitNames();
  const timezone = useOrganizationTimezone();
  const partly = booking.returned_count > 0 && booking.outstanding_count > 0;
  const moment = (key: string, label: string, at: string) => ({
    key,
    label,
    value: formatDateInZone(at, timezone),
    note: isoToWall(at, timezone).time,
  });
  return (
    <div className="flex flex-col gap-4">
      <StatStrip
        items={[
          moment("pickup", t("form.pickup"), booking.starts_at),
          moment("return", t("form.return"), booking.ends_at),
        ]}
      />
      <RecordFrame data-testid="booking-fields">
        <FieldRows
          fields={[
            {
              key: "who",
              label: t("detail.who"),
              value: (
                <>
                  <span className="block">{booking.borrower_name}</span>
                  {booking.borrower_email ? (
                    <span className="block text-xs text-on-muted">
                      <BreakableEmail email={booking.borrower_email} />
                    </span>
                  ) : null}
                </>
              ),
            },
            ...(partly
              ? [
                  {
                    key: "partly",
                    label: t("detail.partlyReturned"),
                    value: t("detail.returnedOf", {
                      returned: booking.returned_count,
                      total: booking.returned_count + booking.outstanding_count,
                    }),
                  },
                ]
              : []),
            { key: "note", label: t("detail.note"), value: booking.note },
          ]}
        />
      </RecordFrame>
      <RecordFrame
        title={t("detail.equipment")}
        data-testid="booking-equipment"
      >
        {booking.lines.map((line) => (
          <LineRow
            key={line.id}
            name={lineName(line, t, names)}
            detail={[line.kit_name, assignedUnits(line, names)]
              .filter(Boolean)
              .join(" · ")}
          />
        ))}
      </RecordFrame>
      {money}
      <RecordFrame title={t("detail.history")} data-testid="booking-history">
        {historyRows(booking, t, timezone, names, amountOf).map((entry) => (
          <LineRow
            key={entry.key}
            name={entry.label}
            detail={
              <>
                {formatDateTime(entry.at)}
                {entry.who ? ` · ${entry.who}` : ""}
                {entry.detail ? (
                  <span className="block">{entry.detail}</span>
                ) : null}
              </>
            }
          />
        ))}
        {!booking.handed_out_at && !booking.returned_at ? (
          <p className="py-3 text-sm text-on-muted">
            {t("detail.notHandedOut")}
          </p>
        ) : null}
      </RecordFrame>
    </div>
  );
}

/** Amounts written in the booking's own currency. */
function useBookingAmount(booking: Booking) {
  const money = useMoney();
  return (amount: string) => money(amount, booking.charges?.currency);
}

function BookingFacts({
  booking,
  money,
}: {
  booking: Booking;
  /** A phone shows these between the equipment and the history. */
  money: React.ReactNode;
}) {
  const { t } = useTranslation("rentals");
  const names = useUnitNames();
  const timezone = useOrganizationTimezone();
  const onPhone = useRecordOnPhone();
  const amountOf = useBookingAmount(booking);
  if (onPhone) return <BookingFactsPhone booking={booking} money={money} />;
  return (
    <div className="flex flex-col gap-3.5 md:gap-5">
      <Card className="flex flex-col gap-3 px-4 py-3.5">
        <h2 className="m-0 text-sm md:text-base font-semibold">
          {t("detail.summary")}
        </h2>
        <Fact label={t("detail.who")}>
          <span className="block">{booking.borrower_name}</span>
          {booking.borrower_email ? (
            <span className="block text-xs text-on-muted break-words [overflow-wrap:anywhere]">
              <BreakableEmail email={booking.borrower_email} />
            </span>
          ) : null}
        </Fact>
        <Fact label={t("detail.period")}>
          {formatDateInZone(booking.starts_at, timezone, {
            variant: "datetime",
          })}
          {" – "}
          {formatDateInZone(booking.ends_at, timezone, { variant: "datetime" })}
        </Fact>
        <Fact label={t("detail.equipment")}>
          {booking.lines.map((line) => (
            <span key={line.id} className="mt-2 block first:mt-0">
              {line.kit_name ? (
                <span className="mb-0.5 block w-fit rounded bg-surface-raised px-1.5 py-0.5 text-xs">
                  {line.kit_name}
                </span>
              ) : null}
              {lineName(line, t, names)}
              {assignedUnits(line, names)
                ? ` → ${assignedUnits(line, names)}`
                : ""}
            </span>
          ))}
        </Fact>
        {booking.returned_count > 0 && booking.outstanding_count > 0 ? (
          <Fact label={t("detail.partlyReturned")}>
            {t("detail.returnedOf", {
              returned: booking.returned_count,
              total: booking.returned_count + booking.outstanding_count,
            })}
          </Fact>
        ) : null}
        {booking.note ? (
          <Fact label={t("detail.note")}>{booking.note}</Fact>
        ) : null}
      </Card>
      <Card className="flex flex-col gap-2 px-4 py-3.5">
        <h2 className="m-0 text-sm md:text-base font-semibold">
          {t("detail.history")}
        </h2>
        {historyRows(booking, t, timezone, names, amountOf).map((entry) => (
          <HistoryRow
            key={entry.key}
            label={entry.label}
            when={entry.at}
            who={entry.who}
          >
            {entry.detail}
          </HistoryRow>
        ))}
        {!booking.handed_out_at && !booking.returned_at ? (
          <p className="m-0 text-xs text-on-muted">
            {t("detail.notHandedOut")}
          </p>
        ) : null}
      </Card>
    </div>
  );
}

function Fact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-on-muted">{label}</span>
      <span className="text-sm">{children}</span>
    </div>
  );
}

type HistoryEntry = {
  key: string;
  at: string;
  label: string;
  who?: string | null;
  detail?: React.ReactNode;
};

/**
 * The booking's card, oldest first: the reservation, the hand-out, every partial return
 * and extension, and the final return.
 *
 * Partial returns and extensions are read from the audit rows: a partial return leaves
 * the booking out, so no field holds it, and an extension overwrites the end it moved
 * from.
 */
function historyRows(
  booking: Booking,
  t: TFunction<"rentals">,
  timezone: string | undefined,
  names: UnitNames,
  amountOf: (amount: string) => string,
): HistoryEntry[] {
  const entries: HistoryEntry[] = [
    {
      key: "reserved",
      at: booking.created_at,
      label: t("detail.reserved"),
      who: booking.created_by_name,
    },
  ];
  if (booking.handed_out_at) {
    entries.push({
      key: "handed-out",
      at: booking.handed_out_at,
      label: t("detail.handedOut"),
    });
  }
  for (const [index, event] of (booking.partial_returns ?? []).entries()) {
    entries.push({
      key: `return-${index}`,
      at: event.at,
      label: t("detail.returnedPartly"),
      who: event.user_name,
      detail: (event.units ?? []).length ? (
        <span className="flex flex-col gap-0.5">
          {(event.units ?? []).map((unit, unitIndex) => (
            <span key={`${unit.item_name}-${unitIndex}`}>
              {unit.item_id
                ? names.label(unit.item_id, { name: unit.item_name })
                : unit.item_name}
              {unit.condition ? ` · ${t(CONDITION_KEYS[unit.condition])}` : ""}
              {unit.note ? ` · ${unit.note}` : ""}
            </span>
          ))}
        </span>
      ) : null,
    });
  }
  for (const [index, event] of (booking.extensions ?? []).entries()) {
    entries.push({
      key: `extension-${index}`,
      at: event.at,
      label: t("detail.extended", {
        date: formatDateInZone(event.ends_at, timezone, {
          variant: "datetime",
        }),
      }),
      who: event.user_name,
      detail: event.previous_ends_at
        ? t("detail.previousEnd", {
            date: formatDateInZone(event.previous_ends_at, timezone, {
              variant: "datetime",
            }),
          })
        : null,
    });
  }
  for (const [index, event] of (booking.money_events ?? []).entries()) {
    const { label, detail } = moneyEventText(t, event, amountOf);
    entries.push({
      key: `money-${index}`,
      at: event.at,
      label,
      who: event.user_name,
      detail,
    });
  }
  if (booking.returned_at) {
    entries.push({
      key: "returned",
      at: booking.returned_at,
      label: t("detail.returned"),
    });
  }
  return entries.sort(
    (left, right) => new Date(left.at).getTime() - new Date(right.at).getTime(),
  );
}

function HistoryRow({
  label,
  when,
  who,
  children,
}: {
  label: string;
  when: string;
  who?: string | null;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-sm">{label}</span>
      <span className="text-xs text-on-muted">
        {formatDateTime(when)}
        {who ? ` · ${who}` : ""}
      </span>
      {children ? (
        <span className="text-xs text-on-secondary">{children}</span>
      ) : null}
    </div>
  );
}
