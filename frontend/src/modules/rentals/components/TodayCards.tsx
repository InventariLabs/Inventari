import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Check } from "lucide-react";

import {
  Badge,
  PHONE_QUERY,
  buttonVariants,
  cn,
  useMediaQuery,
} from "@/module-sdk";

import type { TodayItem } from "../api/rentals";
import { useBookingDates } from "../hooks/useBookingDates";
import { useMoney } from "../lib/money";
import { lateText } from "./BookingStateBadge";
import { Picture } from "./Picture";

/** Which way a card's things go; an expired reservation goes nowhere as it stands. */
export type CardKind = "pickup" | "return" | "expired";

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;

const bookingPath = (item: TodayItem) => `/rentals/bookings/${item.booking_id}`;

/**
 * One booking on the counter: the time on the stub, then who, what, what is still to
 * settle, and the one step the card offers.
 */
export function TodayCard({
  item,
  kind,
  next = false,
  now,
  canWrite,
}: {
  item: TodayItem;
  kind: CardKind;
  /** The pickup due next: the only card that leads with a filled button. */
  next?: boolean;
  now: number;
  canWrite: boolean;
}) {
  const { t } = useTranslation("rentals");
  const chips = item.money ? <MoneyChips item={item} kind={kind} due /> : null;
  const step = stepOf(t, item, kind);
  return (
    <article
      className={cn(
        "flex overflow-hidden rounded-xl border bg-surface-card",
        next ? "border-primary-600" : "border-border",
      )}
    >
      <Stub item={item} kind={kind} next={next} now={now} />
      {/* The pictures stand beside the words where a card is wide enough, and under
          them on a phone and in two narrow columns. */}
      <div className="grid min-w-0 flex-1 grid-cols-1 content-center gap-x-4 gap-y-2 p-3 md:grid-cols-[minmax(0,1fr)_auto_auto] md:items-center md:px-4 xl:grid-cols-[minmax(0,1fr)_auto] 2xl:grid-cols-[minmax(0,1fr)_auto_auto]">
        <Link to={bookingPath(item)} className="block min-w-0 no-underline">
          <span className="block break-words text-sm font-semibold text-on md:text-base">
            {item.borrower_name}
          </span>
          <span className="line-clamp-3 break-words text-sm text-on-muted">
            {item.what}
          </span>
        </Link>
        <Pictures
          item={item}
          className="md:col-start-2 md:row-start-1 xl:col-start-1 xl:row-start-auto 2xl:col-start-2 2xl:row-start-1"
        />
        {chips ? (
          <div className="md:col-span-2 xl:col-span-1 xl:col-start-1 2xl:col-span-2">
            {chips}
          </div>
        ) : null}
        {canWrite ? (
          <div
            className={cn(
              "md:col-start-3 md:row-start-1 xl:col-start-2 xl:row-start-1 2xl:col-start-3 2xl:row-start-1",
              chips
                ? "md:row-span-2 xl:row-span-3 2xl:row-span-2"
                : "xl:row-span-2 2xl:row-span-1",
            )}
          >
            <Link
              to={step.to}
              aria-label={step.named}
              className={cn(
                buttonVariants({ variant: next ? "primary" : "outline" }),
                "w-full no-underline md:w-auto md:min-w-28",
              )}
            >
              {step.label}
            </Link>
          </div>
        ) : null}
      </div>
    </article>
  );
}

/** The card's one step: where it leads and what it is called. */
function stepOf(t: TFunction<"rentals">, item: TodayItem, kind: CardKind) {
  const name = item.what;
  switch (kind) {
    case "pickup":
      return {
        to: `/rentals/bookings/${item.booking_id}/pickup`,
        label: t("today.handOut"),
        named: t("today.handOutNamed", { name }),
      };
    case "return":
      return {
        to: bookingPath(item),
        label: t("today.takeBackShort"),
        named: t("today.takeBackNamed", { name }),
      };
    case "expired":
      return {
        to: bookingPath(item),
        label: t("today.extend"),
        named: t("today.extendNamed", { name }),
      };
  }
}

/**
 * The time of the step and, under it, the other end of the loan; the next pickup says
 * how soon it is instead.
 */
function Stub({
  item,
  kind,
  next,
  now,
}: {
  item: TodayItem;
  kind: CardKind;
  next: boolean;
  now: number;
}) {
  const { t, i18n } = useTranslation("rentals");
  const dates = useBookingDates();
  const end = item.until ?? item.at;
  let lead = dates.time(item.at);
  let under = t("today.untilShort", { date: dates.day(end) });
  if (kind === "return") {
    lead = dates.time(end);
    under = t("today.fromDay", { date: dates.day(item.at) });
  } else if (kind === "expired") {
    // The window passed on whatever day it did, so the day leads.
    lead = dates.day(end);
    under = dates.time(end);
  } else if (next) {
    under = howSoon(item.at, now, i18n.language);
  }
  return (
    <div
      className={cn(
        "flex w-20 shrink-0 flex-col items-center justify-center border-r border-dashed border-border px-1 py-3 text-center md:w-24",
        next ? "bg-primary-50" : "bg-surface-raised",
      )}
    >
      <span className="text-lg font-semibold tabular-nums text-on">{lead}</span>
      <span
        className={cn(
          "text-balance text-xs",
          next ? "font-medium text-on-primary" : "text-on-muted",
        )}
      >
        {under}
      </span>
    </div>
  );
}

/** "in 20 min", or in hours from an hour away. */
function howSoon(at: string, now: number, language: string): string {
  const minutes = Math.round((Date.parse(at) - now) / MINUTE_MS);
  const words = new Intl.RelativeTimeFormat(language, {
    numeric: "auto",
    style: "short",
  });
  return Math.abs(minutes) < MINUTES_PER_HOUR
    ? words.format(minutes, "minute")
    : words.format(Math.round(minutes / MINUTES_PER_HOUR), "hour");
}

/** One picture per unit, and how many more there are than fit. */
function Pictures({
  item,
  className,
}: {
  item: TodayItem;
  className?: string;
}) {
  const pictures = item.pictures ?? [];
  const more = (item.units_count ?? 0) - pictures.length;
  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      {pictures.map((url, unit) => (
        <Picture key={unit} url={url} />
      ))}
      {more > 0 ? (
        <span className="text-sm font-semibold text-on-muted">+{more}</span>
      ) : null}
    </div>
  );
}

/**
 * What a priced booking still asks of the counter. ``due`` leaves the rental's own
 * chip out where the amount stands beside them.
 */
function MoneyChips({
  item,
  kind,
  due = false,
}: {
  item: TodayItem;
  kind: CardKind | "late";
  due?: boolean;
}) {
  const { t } = useTranslation("rentals");
  const money = useMoney();
  const asked = item.money;
  if (!asked) return null;
  const amount = (value: string) => money(value, asked.currency);
  // Before a hand-out a deposit already taken is only to be known; later it goes back.
  const beforeHandOut = kind === "pickup" || kind === "expired";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {due && asked.paid ? (
        <Chip variant="success">
          <Check size={12} aria-hidden="true" />
          {t("charges.paid")}
        </Chip>
      ) : null}
      {due && !asked.paid ? (
        <Chip variant="warning">
          {t("today.toPay", { amount: amount(asked.due) })}
        </Chip>
      ) : null}
      {asked.deposit_to_take ? (
        <Chip>
          {t("today.depositTake", { amount: amount(asked.deposit_to_take) })}
        </Chip>
      ) : null}
      {asked.deposit_held ? (
        <Chip>
          {beforeHandOut
            ? t("today.depositTaken", { amount: amount(asked.deposit_held) })
            : t("today.depositReturn", { amount: amount(asked.deposit_held) })}
        </Chip>
      ) : null}
      {asked.agreement_confirmed ? null : <Chip>{t("today.unconfirmed")}</Chip>}
    </div>
  );
}

function Chip({
  variant = "secondary",
  children,
}: {
  variant?: "secondary" | "success" | "warning";
  children: ReactNode;
}) {
  return (
    <Badge variant={variant} className="gap-1 text-xs">
      {children}
    </Badge>
  );
}

/**
 * A loan past its end: how late, what it comes to with the late fee, and the three ways
 * on — ring the client, extend the loan or take the things back.
 */
export function LateReturn({
  item,
  canWrite,
}: {
  item: TodayItem;
  canWrite: boolean;
}) {
  const { t } = useTranslation("rentals");
  const dates = useBookingDates();
  const money = useMoney();
  const owed = item.money;
  const due = item.until ?? item.at;
  return (
    <article className="flex flex-col gap-3 rounded-xl border border-l-4 border-red-200 border-l-current bg-red-50 p-3 text-on-danger xl:flex-row xl:items-center xl:gap-4 xl:px-4">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
        <Pictures item={item} />
        <div className="min-w-0 flex-[1_1_12rem] space-y-1">
          <Link to={bookingPath(item)} className="block no-underline">
            <span className="block break-words text-sm font-semibold text-on md:text-base">
              {item.borrower_name}
            </span>
            <span className="line-clamp-3 break-words text-sm text-on-muted">
              {item.what}
              {" · "}
              {t("today.wasDue", {
                date: `${dates.weekdayAndDay(due)}, ${dates.time(due)}`,
              })}
            </span>
          </Link>
          <MoneyChips item={item} kind="late" />
        </div>
      </div>
      <div className="xl:text-right">
        <p className="text-base font-semibold text-on-danger">
          {lateText(item.late_minutes ?? 0, t)}
        </p>
        {owed ? (
          <p className="text-sm tabular-nums text-on-secondary">
            {owed.late_fee
              ? t("today.lateAmount", {
                  due: money(owed.due, owed.currency),
                  fee: money(owed.late_fee, owed.currency),
                })
              : money(owed.due, owed.currency)}
            {owed.paid ? ` · ${t("charges.paid")}` : ""}
          </p>
        ) : null}
      </div>
      <LateActions item={item} canWrite={canWrite} />
    </article>
  );
}

function LateActions({
  item,
  canWrite,
}: {
  item: TodayItem;
  canWrite: boolean;
}) {
  const { t } = useTranslation("rentals");
  const isPhone = useMediaQuery(PHONE_QUERY);
  if (!item.phone && !canWrite) return null;
  return (
    <div className="flex flex-wrap gap-2 [&>a]:flex-1 [&>a]:whitespace-nowrap md:[&>a]:flex-none">
      {item.phone ? (
        // A phone dials the number for its holder, so there the word is enough to see.
        <a
          href={`tel:${item.phone.replace(/[^\d+*#,;]/g, "")}`}
          aria-label={
            isPhone ? t("today.call", { phone: item.phone }) : undefined
          }
          className={cn(buttonVariants({ variant: "outline" }), "no-underline")}
        >
          {isPhone
            ? t("today.callShort")
            : t("today.call", { phone: item.phone })}
        </a>
      ) : null}
      {canWrite ? (
        <>
          <Link
            to={bookingPath(item)}
            aria-label={t("today.extendNamed", { name: item.what })}
            className={cn(
              buttonVariants({ variant: "outline" }),
              "no-underline",
            )}
          >
            {t("today.extend")}
          </Link>
          <Link
            to={bookingPath(item)}
            aria-label={t("today.takeBackNamed", { name: item.what })}
            className={cn(
              buttonVariants({ variant: "primary" }),
              "no-underline",
            )}
          >
            {t("today.takeBack")}
          </Link>
        </>
      ) : null}
    </div>
  );
}
