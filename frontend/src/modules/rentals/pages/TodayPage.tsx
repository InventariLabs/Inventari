import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  PackageOpen,
  Plus,
  ScanLine,
  Undo2,
  Wrench,
  BookOpen,
} from "lucide-react";

import {
  Badge,
  Card,
  EmptyState,
  PHONE_QUERY,
  PageActions,
  QueryResult,
  ReadOnlyNotice,
  formatDateInZone,
  useCanWrite,
  useHasPermission,
  useMediaQuery,
  useModulePageHeader,
  useOrganizationTimezone,
} from "@/module-sdk";

import { LateReturn, TodayCard, type CardKind } from "../components/TodayCards";
import { useToday } from "../hooks/useRentals";
import { useUnitNames } from "../hooks/useUnitNames";
import type { Today, TodayItem } from "../api/rentals";

export default function TodayPage() {
  const { t, i18n } = useTranslation("rentals");
  const { setHeader } = useModulePageHeader();
  const timezone = useOrganizationTimezone();
  const canWrite = useCanWrite("rentals");
  // The scanner is the application's own, open to whoever may read its items.
  const canScan = useHasPermission("items:read");
  const today = useToday();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const now = useMinuteClock();
  const language = i18n.language;

  useEffect(() => {
    setHeader({
      // A phone's module bar already names the module.
      title: today.data
        ? longDate(today.data.date, language, timezone)
        : isPhone
          ? t("tabs.today")
          : t("title"),
      subtitle: today.data ? dayCounts(t, today.data) : undefined,
      subtitleOnPhone: true,
      statusBadge: today.data?.late_count ? (
        <Badge variant="danger">
          {t("today.lateSummary", { count: today.data.late_count })}
        </Badge>
      ) : undefined,
      actions: (
        <PageActions
          size="default"
          actions={[
            {
              id: "guide",
              label: t("today.guide"),
              menuIcon: <BookOpen size={16} />,
              variant: "ghost",
              to: "/rentals/guide",
            },
            ...(canScan
              ? [
                  {
                    id: "scan",
                    label: t("common:navigation.scan"),
                    menuIcon: <ScanLine size={16} />,
                    variant: "outline" as const,
                    to: "/inventory/scan",
                  },
                ]
              : []),
            ...(canWrite
              ? [
                  {
                    id: "new",
                    // On a phone only one word fits beside the title and the menu.
                    label: isPhone
                      ? t("today.newShort")
                      : t("today.newBooking"),
                    icon: <Plus size={16} aria-hidden="true" />,
                    role: "create" as const,
                    variant: "primary" as const,
                    to: "/rentals/bookings/new",
                  },
                ]
              : []),
          ]}
        />
      ),
    });
  }, [
    setHeader,
    t,
    today.data,
    language,
    timezone,
    canScan,
    canWrite,
    isPhone,
  ]);

  return (
    <div className="flex flex-col gap-3.5 md:gap-5">
      <ReadOnlyNotice module="rentals" />
      <QueryResult query={today}>
        {(data) => (
          <Board data={data} now={now} canWrite={canWrite} phone={isPhone} />
        )}
      </QueryResult>
    </div>
  );
}

/** The time, moved on each minute, for how soon the next pickup is. */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** "Wednesday, 30 December", on the organization's calendar. */
function longDate(at: string, language: string, timeZone?: string): string {
  const words = new Intl.DateTimeFormat(language, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone,
  }).format(new Date(at));
  return words.charAt(0).toLocaleUpperCase(language) + words.slice(1);
}

/** The day's counts for the line under its date; a day with nothing late says that. */
function dayCounts(t: TFunction<"rentals">, day: Today): string {
  return [
    t("today.pickupsSummary", { count: day.pickups_count }),
    t("today.returnsSummary", { count: day.returns_count }),
    ...(day.late_count ? [] : [t("today.noLate")]),
  ].join(" · ");
}

/**
 * Late returns across the top, then what goes out beside what comes back. A phone draws
 * only what holds something, in the same order, and says a quiet day once.
 */
function Board({
  data,
  now,
  canWrite,
  phone,
}: {
  data: Today;
  now: number;
  canWrite: boolean;
  phone: boolean;
}) {
  const { t } = useTranslation("rentals");
  const expired = data.expired ?? [];
  const cards = (items: TodayItem[], kind: CardKind) =>
    items.map((item, index) => (
      <TodayCard
        key={item.booking_id}
        item={item}
        kind={kind}
        next={kind === "pickup" && index === 0}
        now={now}
        canWrite={canWrite}
      />
    ));
  return (
    <div className="flex flex-col gap-3.5 md:gap-5">
      {data.late.length ? (
        <section
          aria-label={t("today.lateTitle")}
          className="flex flex-col gap-3"
        >
          {data.late.map((item) => (
            <LateReturn key={item.booking_id} item={item} canWrite={canWrite} />
          ))}
        </section>
      ) : null}

      {phone && !data.pickups.length && !data.returns.length ? (
        <Card className="px-4 py-3.5 text-sm text-on-secondary">
          {t("today.quiet")}
        </Card>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-3.5 md:gap-5 xl:grid-cols-2">
        <Column
          title={t("today.pickupsTitle")}
          count={data.pickups.length}
          hidden={phone && !data.pickups.length}
        >
          {data.pickups.length ? (
            cards(data.pickups, "pickup")
          ) : (
            <EmptyState
              variant="compact"
              icon={PackageOpen}
              title={t("today.noPickups")}
              description={t("today.noPickupsHint")}
            />
          )}
        </Column>
        <div className="flex min-w-0 flex-col gap-3.5 md:gap-5">
          <Column
            title={t("today.returnsTitle")}
            count={data.returns.length}
            hidden={phone && !data.returns.length}
          >
            {data.returns.length ? (
              cards(data.returns, "return")
            ) : (
              <EmptyState
                variant="compact"
                icon={Undo2}
                title={t("today.noReturns")}
                description={t("today.noReturnsHint")}
              />
            )}
          </Column>
          <InService data={data} phone={phone} />
        </div>
      </div>

      {expired.length ? (
        <Column
          title={t("today.expiredTitle")}
          count={expired.length}
          hint={t("today.expiredHint")}
        >
          {cards(expired, "expired")}
        </Column>
      ) : null}
    </div>
  );
}

function Column({
  title,
  count,
  hint,
  hidden,
  children,
}: {
  title: string;
  count: number;
  hint?: string;
  hidden?: boolean;
  children: ReactNode;
}) {
  if (hidden) return null;
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <h2 className="text-base font-semibold text-on md:text-lg">
        {title}
        <span className="ml-2 font-normal text-on-muted">{count}</span>
      </h2>
      {hint ? <p className="text-xs text-on-muted">{hint}</p> : null}
      {children}
    </section>
  );
}

/** What a service window or an open repair keeps back. */
function InService({ data, phone }: { data: Today; phone: boolean }) {
  const { t } = useTranslation("rentals");
  const timezone = useOrganizationTimezone();
  const units = useUnitNames();
  const repairs = data.in_repair ?? [];
  const kept = data.in_service.length + repairs.length;
  if (phone && !kept) return null;
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface-card">
      <h2 className="border-b border-border px-4 py-3.5 text-sm font-semibold md:text-base">
        {t("today.inServiceTitle")}
        {phone ? <span className="ml-2 text-on-muted">{kept}</span> : null}
      </h2>
      {kept === 0 ? (
        <EmptyState
          variant="compact"
          className="rounded-none border-0 shadow-none"
          icon={Wrench}
          title={t("today.noService")}
          description={t("today.noServiceHint")}
        />
      ) : (
        <>
          {data.in_service.map((block) => (
            <div
              key={block.id}
              className="flex flex-col gap-0.5 border-b border-border px-4 py-3.5 last:border-b-0"
            >
              <span className="text-sm font-semibold">
                {units.label(block.item_id, {
                  name: block.item_name,
                  serial_number: block.item_serial_number,
                })}
              </span>
              <span className="text-sm text-on-muted">
                {t("today.until", {
                  date: formatDateInZone(block.ends_at, timezone),
                })}
                {" · "}
                {block.reason}
              </span>
            </div>
          ))}
          {repairs.map((repair) => (
            <div
              key={repair.item_id}
              className="flex flex-col gap-0.5 border-b border-border px-4 py-3.5 last:border-b-0"
            >
              <span className="text-sm font-semibold">
                {units.label(repair.item_id, {
                  name: repair.item_name,
                  serial_number: repair.item_serial_number,
                })}
              </span>
              <span className="text-sm text-on-muted">
                {t("today.repairNoDate")}
              </span>
            </div>
          ))}
        </>
      )}
      <p className="px-4 pb-4 pt-2 text-xs text-on-muted">
        {t("today.serviceNote")}
      </p>
    </section>
  );
}
