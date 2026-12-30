import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Package } from "lucide-react";

import {
  ScrollRow,
  cn,
  formatQuantityLocale,
  useOrganizationTimezone,
  useRecordOnPhone,
} from "@/module-sdk";

import type { Booking, Charges } from "../api/rentals";
import { useBookingDates } from "../hooks/useBookingDates";
import { useUnitNames } from "../hooks/useUnitNames";
import {
  DAY_MS,
  bookingAxis,
  lateBar,
  percentBetween,
  priceBars,
  type Axis,
  type LateBar,
  type PriceBar,
} from "../lib/axis";
import { countedText, plainAmount, useMoney } from "../lib/money";
import { DayColumns, NowLine } from "./DayGrid";

type BookedLine = Booking["lines"][number];
type ChargedLine = Charges["lines"][number];
type WordBar = PriceBar & { id: string; label: string; price: string };

/** Past this many things every row is one line high. */
const FULL_ROWS = 5;
/** Longer rentals on a phone draw weeks, not days: a day would be a sliver. */
const PHONE_DAYS = 14;
/** How many bold 12px letters the row of the narrowest phone holds. */
const PHONE_LETTERS = 42;
/** How many letters a bar one column wide holds; past them it leaves the currency out. */
const COLUMN_LETTERS = 6;

const SOLID_BAR = "bg-primary-700 text-primary-foreground dark:bg-primary-800";
const FURTHER_BAR =
  "border border-primary-300 bg-primary-100 text-center text-on-primary";
const QUIET_BAR = "border border-border bg-surface-inset text-on-secondary";
const LATE_BAR =
  "bg-[repeating-linear-gradient(135deg,theme(colors.red.700)_0_8px,theme(colors.red.800)_8px_16px)] text-destructive-foreground";
const WAIVED_BAR = "border border-red-200 bg-red-50 text-on-danger";

/** The things a booking takes, over the days it takes them. */
export function BookingAxis({ booking }: { booking: Booking }) {
  const onPhone = useRecordOnPhone();
  const { t } = useTranslation("rentals");
  const hours = Math.ceil(
    ((Date.parse(booking.ends_at) - Date.parse(booking.starts_at)) * 24) /
      DAY_MS,
  );
  const length =
    booking.charges || hours >= 24
      ? t("counted.days", {
          count: booking.charges?.days ?? Math.ceil(hours / 24),
        })
      : t("counted.hours", { count: hours });
  const note = booking.note ? (
    <p className="m-0 border-t border-border px-4 py-3 text-sm [overflow-wrap:anywhere]">
      <span className="text-on-muted">{t("detail.note")}: </span>
      {booking.note}
    </p>
  ) : null;
  return (
    <section
      aria-label={t("detail.equipment")}
      data-testid="booking-axis"
      className="overflow-hidden rounded-xl border border-border bg-surface-card"
    >
      {onPhone ? (
        <PhoneAxis booking={booking} length={length} />
      ) : (
        <WideAxis booking={booking} length={length} />
      )}
      {note}
    </section>
  );
}

/** What a line's bars and its total say. */
function useLineWords(booking: Booking) {
  const { t, i18n } = useTranslation("rentals");
  const names = useUnitNames();
  const format = useMoney();
  const charges = booking.charges;
  const money = (amount: number, short = false) =>
    format(amount, charges?.currency, { short });
  const times = (line: BookedLine) =>
    line.quantity > 1 ? ` × ${formatQuantityLocale(line.quantity)}` : "";

  function units(line: BookedLine): string {
    const { quantity } = line;
    if (line.item_id) {
      const known = line.units?.[0];
      return (
        names.identifier(line.item_id, {
          ...known,
          name: line.item_name ?? "",
        }) ?? ""
      );
    }
    const given = (line.units ?? []).map((unit) =>
      names.label(unit.item_id, { ...unit, name: unit.item_name }),
    );
    return given.length
      ? given.join(", ")
      : t("detail.anyUnits", { count: quantity });
  }

  function period(bar: PriceBar, charged: ChargedLine | undefined): string {
    if (bar.period === null)
      return charged ? countedText(t, charged.counted) : "";
    if (bar.count > 1) {
      const key =
        bar.period === "month"
          ? "counted.months"
          : bar.period === "week"
            ? "counted.weeks"
            : bar.period === "hour"
              ? "counted.hours"
              : "counted.days";
      return t(key, { count: bar.count });
    }
    if (bar.period === "month") return t("axis.month");
    if (bar.period === "week") return t("axis.week");
    return bar.period === "hour"
      ? t("counted.hours", { count: 1 })
      : t("axis.day");
  }

  return {
    name: (line: BookedLine) =>
      `${line.item_id ? (line.item_name ?? "—") : line.model}${times(line)}`,
    detail: (line: BookedLine) =>
      [line.kit_name, units(line)].filter(Boolean).join(" · "),
    charged: (line: BookedLine) =>
      charges?.lines.find((candidate) => candidate.line_id === line.id),
    total: (charged: ChargedLine | undefined) =>
      charged?.amount == null ? "–" : money(Number(charged.amount)),
    plainPrice: (bar: PriceBar) =>
      bar.amount === null
        ? ""
        : `${isFurther(bar) ? "+" : ""}${plainAmount(bar.amount, i18n.language, { short: true })}`,
    price: (bar: PriceBar) => {
      if (bar.amount === null) return "";
      return bar.period === "day" || bar.period === "further_day"
        ? `+${money(bar.amount, true)}`
        : money(bar.amount);
    },
    period: (
      bar: PriceBar,
      line: BookedLine,
      charged: ChargedLine | undefined,
    ) =>
      isFurther(bar)
        ? period(bar, charged)
        : `${period(bar, charged)}${charged ? times(line) : ""}`,
    late: (late: LateBar) =>
      charges?.late_fee?.cancelled_at
        ? { label: t("axis.lateWaived"), amount: "" }
        : {
            label: late.each
              ? t("axis.lateTimes", {
                  days: late.each.days,
                  perDay: money(late.each.perDay, true),
                })
              : t("axis.late"),
            amount: late.amount === null ? "" : `+${money(late.amount)}`,
          },
  };
}

/** A day on top of a week or a month, priced by itself. */
const isFurther = (bar: PriceBar) =>
  bar.period === "day" || bar.period === "further_day" || bar.period === "hour";

/** Whether a bar is about one column wide: a day, or a week on an axis of weeks. */
const isOneColumn = (bar: PriceBar, step: number) =>
  isFurther(bar) || (step > 1 && bar.period === "week");

function barLook(booking: Booking, bar: PriceBar): string {
  if (booking.status === "CANCELLED") return QUIET_BAR;
  return isFurther(bar) ? FURTHER_BAR : SOLID_BAR;
}

function Picture({
  url,
  small = false,
}: {
  url?: string | null;
  small?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-raised",
        small ? "h-7 w-7" : "h-10 w-10 md:h-12 md:w-12",
      )}
    >
      {url ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          className="h-full w-full object-cover"
        />
      ) : (
        <Package size={small ? 16 : 20} className="text-on-muted" />
      )}
    </div>
  );
}

function WideAxis({ booking, length }: { booking: Booking; length: string }) {
  const { t, i18n } = useTranslation("rentals");
  const timezone = useOrganizationTimezone();
  const dates = useBookingDates();
  const words = useLineWords(booking);
  const now = Date.now();
  const axis = bookingAxis(booking, now, timezone);
  const at = (ms: number) => percentBetween(ms, axis.startMs, axis.endMs);
  const compact = booking.lines.length > FULL_ROWS;
  // A calendar day is read in UTC, where it is written without a clock.
  const weekday = new Intl.DateTimeFormat(i18n.language, {
    weekday: "short",
    timeZone: "UTC",
  });
  const isWeekend = (day: string) =>
    axis.step === 1 && [0, 6].includes(new Date(day).getUTCDay());
  const nowAt = at(now);
  const nowInView = nowAt >= 0 && nowAt <= 100;
  const columns = {
    gridTemplateColumns: `minmax(260px, 340px) minmax(${axis.days.length * 42}px, 1fr) 140px`,
  };
  const late = Boolean(booking.is_late);
  return (
    <ScrollRow arrows={false}>
      <div className="min-w-fit">
        <div
          className="grid border-b border-border bg-surface-raised"
          style={columns}
        >
          <dl className="m-0 flex flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2.5">
            {[
              { label: t("form.pickup"), at: booking.starts_at, late: false },
              { label: t("form.return"), at: booking.ends_at, late },
            ].map((moment) => (
              <div key={moment.label}>
                <dt className="text-xs text-on-secondary">{moment.label}</dt>
                <dd
                  className={cn(
                    "m-0 whitespace-nowrap text-sm font-semibold tabular-nums 2xl:text-base",
                    moment.late && "text-on-danger",
                  )}
                >
                  {dates.weekdayAndDay(moment.at)}, {dates.time(moment.at)}
                </dd>
              </div>
            ))}
          </dl>
          <div className="relative">
            <DayColumns days={axis.days} shaded={isWeekend} />
            <div
              className="relative grid h-full items-center pb-4 pt-2 text-center"
              style={{
                gridTemplateColumns: `repeat(${axis.days.length}, minmax(0, 1fr))`,
              }}
            >
              {axis.days.map((day) =>
                axis.step === 1 ? (
                  <div key={day}>
                    <span className="block text-xs text-on-secondary">
                      {weekday.format(new Date(day))}
                    </span>
                    <span className="block text-base tabular-nums">
                      {Number(day.slice(-2))}
                    </span>
                  </div>
                ) : (
                  <span
                    key={day}
                    className="whitespace-nowrap text-xs text-on-secondary tabular-nums"
                  >
                    {dates.day(day)}
                  </span>
                ),
              )}
            </div>
            {nowInView ? (
              <span
                className="absolute bottom-0 -translate-x-1/2 rounded-t bg-current px-1.5 py-px text-[10px]"
                style={{ left: `${Math.min(Math.max(nowAt, 2), 98)}%` }}
              >
                <span className="text-surface-card">{t("axis.now")}</span>
              </span>
            ) : null}
          </div>
          <div className="flex items-center justify-end border-l border-border px-4 text-right text-sm text-on-secondary">
            {length}
          </div>
        </div>
        {booking.lines.map((line) => {
          const charged = words.charged(line);
          return (
            <div
              key={line.id}
              data-testid="booking-axis-row"
              className="grid border-b border-border last:border-b-0"
              style={columns}
            >
              <div
                className={cn(
                  "flex min-w-0 items-center gap-3 px-4",
                  compact ? "py-1.5" : "py-3",
                )}
              >
                <Picture url={line.image_url} small={compact} />
                <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
                  <span className={cn("font-semibold", !compact && "block")}>
                    {words.name(line)}
                  </span>{" "}
                  <span className="text-xs text-on-muted">
                    {words.detail(line)}
                  </span>
                </div>
              </div>
              <Track
                booking={booking}
                line={line}
                axis={axis}
                now={now}
                compact={compact}
                shaded={isWeekend}
                length={length}
              />
              <div className="flex flex-col items-end justify-center border-l border-border px-4 text-right">
                {booking.charges ? (
                  <span className="whitespace-nowrap text-sm font-semibold tabular-nums">
                    {words.total(charged)}
                  </span>
                ) : null}
                {/* Narrow columns leave the bars' words no room. */}
                {charged && axis.step > 1 ? (
                  <span className="text-xs text-on-muted">
                    {countedText(t, charged.counted)}
                  </span>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </ScrollRow>
  );
}

/**
 * The bars of the cells that are cut, by their ``data-bar``. Only the screen knows
 * how wide a bar is, so their words are measured.
 */
function useCutBars() {
  const ref = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState("");
  useLayoutEffect(() => {
    const track = ref.current;
    if (!track) return;
    const measure = () =>
      setCut(
        Array.from(track.querySelectorAll<HTMLElement>("[data-bar]"))
          .filter((bar) =>
            Array.from(bar.children).some(
              (words) => words.scrollWidth > words.clientWidth,
            ),
          )
          .map((bar) => bar.dataset.bar)
          .join(" "),
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(track);
    return () => observer.disconnect();
  });
  return { ref, cut: cut ? cut.split(" ") : [] };
}

function cutPriceText(
  t: TFunction<"rentals">,
  bars: WordBar[],
  charged: ChargedLine | undefined,
  cutPrices: WordBar[],
  total: string,
) {
  if (!cutPrices.length) return "";
  if (bars.length > 1 && charged) {
    return [countedText(t, charged.counted), total].filter(Boolean).join(" · ");
  }
  return [cutPrices[0].label, cutPrices[0].price].filter(Boolean).join(" · ");
}

function CutWords({
  first,
  priceWords,
  lateWords,
  at,
}: {
  first: PriceBar | LateBar | null;
  priceWords: string;
  lateWords: string;
  at: (ms: number) => number;
}) {
  if (!first) return null;
  const from = at(first.startMs);
  const to = at(first.endMs);
  return (
    // Starts where its bar does, or ends there in the right half.
    <p
      data-testid="booking-axis-words"
      className={cn(
        "relative m-0 pb-1.5 text-xs tabular-nums",
        from + to > 100 && "text-right",
      )}
      style={
        from + to > 100
          ? { paddingRight: `${Math.max(100 - to, 0)}%` }
          : { paddingLeft: `${Math.max(from, 0)}%` }
      }
    >
      <span className="bg-surface-card">{priceWords}</span>
      {lateWords ? (
        <span className="bg-surface-card text-on-danger">
          {priceWords ? " · " : ""}
          {lateWords}
        </span>
      ) : null}
    </p>
  );
}

/** One thing's days. A bar too narrow for its words has them written under it. */
function Track({
  booking,
  line,
  axis,
  now,
  compact,
  shaded,
  length,
}: {
  booking: Booking;
  line: BookedLine;
  axis: Axis;
  now: number;
  compact: boolean;
  shaded: (day: string) => boolean;
  length: string;
}) {
  const { t } = useTranslation("rentals");
  const words = useLineWords(booking);
  const { ref, cut } = useCutBars();
  const at = (ms: number) => percentBetween(ms, axis.startMs, axis.endMs);
  const charged = words.charged(line);
  const stretch = lateBar(booking, line, now);
  const late = stretch ? words.late(stretch) : null;
  const bars = priceBars(booking, charged, axis.step).map((bar) => ({
    ...bar,
    id: `price-${bar.startMs}`,
    label: words.period(bar, line, charged) || length,
    price: words.price(bar),
  }));

  const cutPrices = bars.filter((bar) => cut.includes(bar.id));
  const cutLate = late && cut.includes("late") ? late : null;
  // Several bars share one price: it is said once, as the whole line's.
  const priceWords = cutPriceText(
    t,
    bars,
    charged,
    cutPrices,
    words.total(charged),
  );
  const lateWords = cutLate
    ? [cutLate.label, cutLate.amount].filter(Boolean).join(" · ")
    : "";
  const first = cutPrices[0] ?? (cutLate ? stretch : null);

  return (
    <div className="relative flex flex-col">
      <DayColumns days={axis.days} shaded={shaded} />
      {/* Under the bars, whose words it would strike through. */}
      <NowLine percent={at(now)} className="bg-current" />
      <div
        ref={ref}
        className={cn(
          "relative grow",
          compact ? "min-h-record-row" : "min-h-[84px]",
        )}
      >
        {bars.map((bar) => (
          <Bar
            key={bar.id}
            id={bar.id}
            cut={cut.includes(bar.id)}
            narrow={
              isOneColumn(bar, axis.step) && bar.price.length > COLUMN_LETTERS
                ? words.plainPrice(bar)
                : undefined
            }
            look={barLook(booking, bar)}
            joined={stretch !== null && bar.endMs === stretch.startMs}
            compact={compact}
            wordless={axis.step > 1 && isFurther(bar)}
            left={at(bar.startMs)}
            right={at(bar.endMs)}
            label={bar.label}
            amount={bar.price}
          />
        ))}
        {stretch && late ? (
          <Bar
            id="late"
            cut={cut.includes("late")}
            look={cn(
              booking.charges?.late_fee?.cancelled_at ? WAIVED_BAR : LATE_BAR,
              "rounded-l-none",
            )}
            compact={compact}
            left={at(stretch.startMs)}
            right={at(stretch.endMs)}
            {...late}
          />
        ) : null}
      </div>
      <CutWords
        first={first}
        priceWords={priceWords}
        lateWords={lateWords}
        at={at}
      />
    </div>
  );
}

function Bar({
  id,
  cut,
  look,
  joined = false,
  compact,
  wordless = false,
  left,
  right,
  label,
  amount,
  narrow = amount,
}: {
  id: string;
  /** Its words do not fit: they keep their place unseen, to be measured again. */
  cut: boolean;
  look: string;
  /** Runs into the late stretch after it. */
  joined?: boolean;
  compact: boolean;
  /** A few days on an axis of weeks: the row's total says how many. */
  wordless?: boolean;
  left: number;
  right: number;
  label: string;
  amount: string;
  /** The amount as the bar shows it where the whole one would be cut. */
  narrow?: string;
}) {
  return (
    <div
      data-bar={id}
      title={[label, amount].filter(Boolean).join(" · ")}
      className={cn(
        "absolute flex min-w-2 flex-col justify-center overflow-hidden whitespace-nowrap rounded-lg px-2 text-xs",
        compact ? "inset-y-2" : "inset-y-4",
        look,
        joined && "rounded-r-none",
      )}
      style={{
        left: `${left}%`,
        width: `calc(${right - left}% - ${joined ? 0 : 2}px)`,
      }}
    >
      {wordless ? null : (
        <span className={cn("truncate font-medium", cut && "invisible")}>
          {label}
          {compact && amount ? (
            <span className="font-normal"> · {narrow}</span>
          ) : null}
        </span>
      )}
      {!wordless && !compact && amount ? (
        <span className={cn("truncate tabular-nums", cut && "invisible")}>
          {narrow}
        </span>
      ) : null}
    </div>
  );
}

function PhoneAxis({ booking, length }: { booking: Booking; length: string }) {
  const { t } = useTranslation("rentals");
  const dates = useBookingDates();
  const words = useLineWords(booking);
  const now = Date.now();
  const compact = booking.lines.length > FULL_ROWS;
  const start = Date.parse(booking.starts_at);
  const end = Date.parse(booking.ends_at);
  const step = end - start > PHONE_DAYS * DAY_MS ? 7 : 1;
  const moment = (label: string, at: string, late = false) => (
    <div className="last:text-right">
      <span className="block text-xs text-on-muted">{label}</span>
      <span
        className={cn("block text-lg tabular-nums", late && "text-on-danger")}
      >
        {dates.weekdayAndDay(at)}
      </span>
      <span className="block text-xs text-on-muted">{dates.time(at)}</span>
    </div>
  );
  return (
    <div className="divide-y divide-border px-4">
      <div className="flex items-center justify-between gap-2 py-3">
        {moment(t("form.pickup"), booking.starts_at)}
        <span className="text-sm text-on-muted">{length}</span>
        {moment(t("form.return"), booking.ends_at, booking.is_late)}
      </div>
      {booking.lines.map((line) => {
        const charged = words.charged(line);
        const stretch = lateBar(booking, line, now);
        const late = stretch ? words.late(stretch) : null;
        const span = (stretch?.endMs ?? end) - start;
        return (
          <div
            key={line.id}
            data-testid="booking-axis-row"
            className={cn("flex flex-col gap-2", compact ? "py-2" : "py-3")}
          >
            <div className="flex items-center gap-3">
              <Picture url={line.image_url} small={compact} />
              <div className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
                <span className="block font-semibold">{words.name(line)}</span>
                <span className="text-xs text-on-muted">
                  {[
                    words.detail(line),
                    // The bars of a week are too narrow for their words.
                    charged && step > 1 && countedText(t, charged.counted),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              {booking.charges ? (
                <span className="whitespace-nowrap text-sm font-semibold tabular-nums">
                  {words.total(charged)}
                </span>
              ) : null}
            </div>
            <div className="flex h-7 gap-0.5">
              {priceBars(booking, charged, step).map((bar) => {
                const period = words.period(bar, line, charged) || length;
                const price = words.price(bar);
                return (
                  <Segment
                    key={bar.startMs}
                    look={barLook(booking, bar)}
                    share={(bar.endMs - bar.startMs) / span}
                    words={[
                      [period, price].filter(Boolean).join(" · "),
                      ...(isFurther(bar) && bar.amount !== null
                        ? [price, words.plainPrice(bar)]
                        : [period, price]),
                    ].filter(Boolean)}
                  />
                );
              })}
              {stretch ? (
                <Segment
                  look={
                    booking.charges?.late_fee?.cancelled_at
                      ? WAIVED_BAR
                      : LATE_BAR
                  }
                  share={(stretch.endMs - stretch.startMs) / span}
                  words={[late?.amount || late?.label || ""]}
                />
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** A phone's bar: as wide as its share of the time, with the words that fit it. */
function Segment({
  look,
  share,
  words,
}: {
  look: string;
  /** Of the row, from 0 to 1. */
  share: number;
  /** From the fullest to the shortest. */
  words: string[];
}) {
  return (
    <span
      className={cn(
        "flex min-w-2 items-center justify-center overflow-hidden whitespace-nowrap rounded-md px-0.5 text-xs font-medium tabular-nums",
        look,
      )}
      style={{ flex: `${share} 1 0` }}
    >
      {words.find((text) => text.length <= share * PHONE_LETTERS)}
    </span>
  );
}
