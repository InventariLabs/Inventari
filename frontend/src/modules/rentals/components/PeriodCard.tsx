import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  InlineQueryError,
  categoryLabel,
  cn,
  useOrganizationTimezone,
  useRecordOnPhone,
} from "@/module-sdk";

import { useBookingDates } from "../hooks/useBookingDates";
import { useBufferRules } from "../hooks/useRentals";
import { DAY_MS } from "../lib/axis";
import { addDays, clockLength, daysBetween, isoDate } from "../lib/datetime";
import { PRESETS, pickDay, samePeriod, type Period } from "../lib/period";
import { DateTimeField } from "./DateTimeField";

const STRIP_DAYS = 14;

/** The hours kept free around bookings, where any are set. */
function BufferHint() {
  const { t } = useTranslation("rentals");
  const rules = useBufferRules();
  if (rules.isError)
    return (
      <InlineQueryError
        error={rules.error}
        message={t("errors.loadBuffers")}
        onRetry={() => void rules.refetch()}
      />
    );
  if (!rules.data?.length) return null;
  const listed = rules.data.map((rule) => {
    const name =
      rule.model ??
      categoryLabel(t, rule.category_code, rule.category_name ?? "");
    const hours = t("buffers.hours", {
      before: rule.hours_before,
      after: rule.hours_after,
    });
    return `${name}: ${hours}`;
  });
  return (
    <p className="m-0 text-xs text-on-muted">
      {t("form.bufferHint", { rules: listed.join("; ") })}
    </p>
  );
}

/** One end of the window; a dash while its day or time is missing. */
function Moment({ label, at }: { label: string; at: string }) {
  const dates = useBookingDates();
  // A phone has the room for both ends on one line only without the weekdays.
  const phone = useRecordOnPhone();
  const day = () => (phone ? dates.day(at) : dates.weekdayAndDay(at));
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-on-muted">{label}</div>
      <div className="text-base font-medium tabular-nums md:text-lg">
        {at ? `${day()} · ${dates.time(at)}` : "—"}
      </div>
    </div>
  );
}

/** Two weeks to press the pickup and the return on, from a tablet up. */
function DayStrip({
  period,
  onPick,
}: {
  period: Period;
  onPick: (day: string) => void;
}) {
  const { t, i18n } = useTranslation("rentals");
  const timezone = useOrganizationTimezone();
  const today = isoDate(new Date().toISOString(), timezone);
  // The strip stays put while days are pressed on it, and moves when the pickup
  // is set somewhere it does not reach.
  const [first, setFirst] = useState(today);
  const { startDate, endDate } = period;
  if (
    startDate &&
    (startDate < first || startDate > addDays(first, STRIP_DAYS - 1))
  ) {
    const inReach =
      startDate >= today && startDate <= addDays(today, STRIP_DAYS - 1);
    setFirst(inReach ? today : startDate);
  }
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(i18n.language, { ...options, timeZone: "UTC" });
  const short = format({ weekday: "short" });
  const full = format({ weekday: "long", day: "numeric", month: "long" });
  return (
    <div
      role="group"
      aria-label={t("period.days")}
      className="hidden grid-cols-7 gap-1 md:grid xl:grid-cols-[repeat(14,minmax(0,1fr))] 2xl:min-w-[30rem] 2xl:flex-1"
    >
      {daysBetween(first, STRIP_DAYS).map((day) => {
        const date = new Date(`${day}T00:00:00Z`);
        const end = day === startDate || day === endDate;
        const inside = startDate !== "" && day > startDate && day < endDate;
        const weekendDay = date.getUTCDay() % 6 === 0;
        return (
          <Button
            key={day}
            type="button"
            variant={end ? "primary" : "ghost"}
            size="content"
            aria-pressed={end || inside}
            className={cn(
              "h-control-lg flex-col gap-0 px-0 tabular-nums",
              inside && "bg-primary-50",
              !end && !inside && weekendDay && "text-on-muted",
            )}
            onClick={() => onPick(day)}
          >
            <span className="text-[10px] font-medium leading-3">
              {short.format(date)}
            </span>
            <span className="text-sm font-semibold leading-4">
              {date.getUTCDate()}
            </span>
            {/* The name starts with what the key shows, then the whole date. */}
            <span className="sr-only">{full.format(date)}</span>
          </Button>
        );
      })}
    </div>
  );
}

/** When the things are taken and brought back: the page asks this first. */
export function PeriodCard({
  period,
  startsAt,
  endsAt,
  onChange,
}: {
  period: Period;
  /** The same window as two instants, "" for one not filled in. */
  startsAt: string;
  endsAt: string;
  onChange: (period: Period) => void;
}) {
  const { t } = useTranslation("rentals");
  const timezone = useOrganizationTimezone();
  const [exact, setExact] = useState(false);
  const [picking, setPicking] = useState(false);
  const presetLabels = {
    oneDay: t("period.oneDay"),
    weekend: t("period.weekend"),
    week: t("period.week"),
  };
  const complete = Boolean(startsAt && endsAt);
  const inOrder = complete && Date.parse(endsAt) > Date.parse(startsAt);
  // A window that is incomplete or the wrong way round is put right in the
  // fields, so they stay.
  const fields = exact || !inOrder;
  const set = (patch: Partial<Period>) => onChange({ ...period, ...patch });
  return (
    <section
      aria-label={t("form.when")}
      // One row where a wide screen has the room; what is opened goes under it.
      className="flex flex-col gap-3 rounded-xl border border-border bg-surface-card p-4 2xl:flex-row 2xl:flex-wrap 2xl:items-center 2xl:gap-x-6"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 md:justify-start">
        <Moment label={t("form.pickup")} at={startsAt} />
        {inOrder ? (
          <span className="pb-1 text-sm text-on-muted">
            <span className="max-md:hidden">→ </span>
            {t("counted.days", {
              count: Math.max(
                1,
                Math.ceil(clockLength(startsAt, endsAt, timezone) / DAY_MS),
              ),
            })}
            <span className="max-md:hidden"> →</span>
          </span>
        ) : null}
        <Moment label={t("form.return")} at={endsAt} />
      </div>
      <DayStrip
        period={period}
        onPick={(day) => {
          const picked = pickDay(period, day, picking);
          setPicking(picked.picking);
          onChange(picked.period);
        }}
      />
      <div className="flex flex-wrap gap-2 [&>button]:whitespace-nowrap max-md:[&>button]:flex-auto max-md:[&>button]:px-2">
        {PRESETS.map((preset) => {
          const next = preset.of(period);
          return (
            <Button
              key={preset.key}
              type="button"
              variant={samePeriod(period, next) ? "primary" : "outline"}
              aria-pressed={samePeriod(period, next)}
              // A preset counts from the pickup.
              disabled={!startsAt}
              onClick={() => {
                setPicking(false);
                onChange(next);
              }}
            >
              {presetLabels[preset.key]}
            </Button>
          );
        })}
        <Button
          type="button"
          variant="outline"
          aria-expanded={fields}
          onClick={() => setExact(!fields)}
        >
          {t("period.other")}
        </Button>
      </div>
      {fields ? (
        <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:basis-full">
          <DateTimeField
            id="rental-start"
            label={t("form.pickup")}
            date={period.startDate}
            time={period.startTime}
            onDateChange={(startDate) => set({ startDate })}
            onTimeChange={(startTime) => set({ startTime })}
            required
          />
          <DateTimeField
            id="rental-end"
            label={t("form.return")}
            date={period.endDate}
            time={period.endTime}
            onDateChange={(endDate) => set({ endDate })}
            onTimeChange={(endTime) => set({ endTime })}
            required
            error={complete && !inOrder ? t("form.windowOrder") : undefined}
          />
        </div>
      ) : null}
      <div className="empty:hidden 2xl:basis-full">
        <BufferHint />
      </div>
    </section>
  );
}
