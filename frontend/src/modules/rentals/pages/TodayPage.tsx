import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Clock,
  PackageOpen,
  Plus,
  Undo2,
  Wrench,
  BookOpen,
} from "lucide-react";

import {
  Card,
  EmptyState,
  PHONE_QUERY,
  PageActions,
  QueryResult,
  ReadOnlyNotice,
  StatStrip,
  buttonVariants,
  formatDateInZone,
  useCanWrite,
  useMediaQuery,
  useModulePageHeader,
  useOrganizationTimezone,
} from "@/module-sdk";

import { BookingStateBadge } from "../components/BookingStateBadge";
import { useToday } from "../hooks/useRentals";
import { useUnitNames } from "../hooks/useUnitNames";
import type { Today, TodayItem } from "../api/rentals";

export default function TodayPage() {
  const { t } = useTranslation("rentals");
  const { setHeader } = useModulePageHeader();
  const timezone = useOrganizationTimezone();
  const canWrite = useCanWrite("rentals");
  const today = useToday();
  const units = useUnitNames();
  const isPhone = useMediaQuery(PHONE_QUERY);

  useEffect(() => {
    setHeader({
      // A phone's module bar already names the module.
      title: isPhone ? t("tabs.today") : t("title"),
      subtitle: today.data
        ? formatDateInZone(today.data.date, timezone)
        : undefined,
      actions: (
        <PageActions
          size="default"
          actions={[
            {
              id: "guide",
              label: t("today.guide"),
              menuIcon: <BookOpen size={16} />,
              variant: "outline",
              to: "/rentals/guide",
            },
            ...(canWrite
              ? [
                  {
                    id: "new",
                    // Beside the title and the menu a phone has room for one
                    // word.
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
  }, [setHeader, t, today.data, timezone, canWrite, isPhone]);

  return (
    <div className="flex flex-col gap-3.5 md:gap-5">
      <ReadOnlyNotice module="rentals" />
      <QueryResult query={today}>
        {(data) => (
          <div className="flex flex-col gap-3.5 md:gap-5">
            <Counters counts={data} phone={isPhone} />

            {/* A phone draws only the sections that hold something, and says a
                quiet day once. */}
            {isPhone && !data.pickups.length && !data.returns.length ? (
              <Card className="px-4 py-3.5 text-sm text-on-secondary">
                {t("today.quiet")}
              </Card>
            ) : null}

            <div className="flex flex-wrap items-start gap-3.5 md:gap-5">
              <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-3.5 md:gap-5">
                <Section
                  title={t("today.lateTitle")}
                  hidden={isPhone && !data.late.length}
                >
                  {data.late.length === 0 ? (
                    <EmptyState
                      variant="compact"
                      className="rounded-none border-0 shadow-none"
                      icon={Clock}
                      title={t("today.noLate")}
                      description={t("today.noLateHint")}
                    />
                  ) : (
                    data.late.map((item) => (
                      <BookingRow
                        key={item.booking_id}
                        item={item}
                        late
                        timeOf="due"
                        lateMinutes={item.late_minutes}
                        action={
                          canWrite ? (
                            <div className="flex flex-wrap gap-2">
                              <Link
                                to={`/rentals/bookings/${item.booking_id}`}
                                aria-label={t("today.extendNamed", {
                                  name: item.what,
                                })}
                                className={buttonVariants({
                                  variant: "outline",
                                  size: "sm",
                                })}
                              >
                                {t("today.extend")}
                              </Link>
                              <Link
                                to={`/rentals/bookings/${item.booking_id}`}
                                aria-label={t("today.takeBackNamed", {
                                  name: item.what,
                                })}
                                className={buttonVariants({
                                  variant: "primary",
                                  size: "sm",
                                })}
                              >
                                {t("today.takeBack")}
                              </Link>
                            </div>
                          ) : undefined
                        }
                      />
                    ))
                  )}
                </Section>

                {(data.expired ?? []).length ? (
                  <Section title={t("today.expiredTitle")}>
                    <p className="px-4 pt-3 text-xs text-on-muted">
                      {t("today.expiredHint")}
                    </p>
                    {(data.expired ?? []).map((item) => (
                      <BookingRow
                        key={item.booking_id}
                        item={item}
                        badge="RESERVED"
                        timeOf="return"
                        action={
                          canWrite ? (
                            <Link
                              to={`/rentals/bookings/${item.booking_id}`}
                              aria-label={t("today.extendNamed", {
                                name: item.what,
                              })}
                              className={buttonVariants({
                                variant: "outline",
                                size: "sm",
                              })}
                            >
                              {t("today.extend")}
                            </Link>
                          ) : undefined
                        }
                      />
                    ))}
                  </Section>
                ) : null}

                <Section
                  title={t("today.pickupsTitle")}
                  hidden={isPhone && !data.pickups.length}
                >
                  {data.pickups.length === 0 ? (
                    <EmptyState
                      variant="compact"
                      className="rounded-none border-0 shadow-none"
                      icon={PackageOpen}
                      title={t("today.noPickups")}
                      description={t("today.noPickupsHint")}
                    />
                  ) : (
                    data.pickups.map((item) => (
                      <BookingRow
                        key={item.booking_id}
                        item={item}
                        badge="RESERVED"
                        action={
                          canWrite ? (
                            <Link
                              to={`/rentals/bookings/${item.booking_id}/pickup`}
                              aria-label={t("today.handOutNamed", {
                                name: item.what,
                              })}
                              className={buttonVariants({
                                variant: "outline",
                                size: "sm",
                              })}
                            >
                              {t("today.handOut")}
                            </Link>
                          ) : undefined
                        }
                      />
                    ))
                  )}
                </Section>

                <Section
                  title={t("today.returnsTitle")}
                  hidden={isPhone && !data.returns.length}
                >
                  {data.returns.length === 0 ? (
                    <EmptyState
                      variant="compact"
                      className="rounded-none border-0 shadow-none"
                      icon={Undo2}
                      title={t("today.noReturns")}
                      description={t("today.noReturnsHint")}
                    />
                  ) : (
                    data.returns.map((item) => (
                      <BookingRow
                        key={item.booking_id}
                        item={item}
                        timeOf="return"
                        badge="PICKED_UP"
                        action={
                          canWrite ? (
                            <Link
                              to={`/rentals/bookings/${item.booking_id}`}
                              aria-label={t("today.takeBackNamed", {
                                name: item.what,
                              })}
                              className={buttonVariants({
                                variant: "outline",
                                size: "sm",
                              })}
                            >
                              {t("today.takeBack")}
                            </Link>
                          ) : undefined
                        }
                      />
                    ))
                  )}
                </Section>
              </div>

              <aside className="min-w-0 flex-1 basis-72">
                <Section
                  title={t("today.inServiceTitle")}
                  hidden={isPhone && !serviced(data)}
                  count={isPhone ? serviced(data) : undefined}
                >
                  {serviced(data) === 0 ? (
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
                      {(data.in_repair ?? []).map((repair) => (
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
                </Section>
              </aside>
            </div>
          </div>
        )}
      </QueryResult>
    </div>
  );
}

/** How many units a service window or an open repair keeps back. */
function serviced(data: Today): number {
  return data.in_service.length + (data.in_repair ?? []).length;
}

/** The day in three figures: cards from `md` up, one strip on a phone. Late is
 * red only while something is. */
function Counters({ counts, phone }: { counts: Today; phone: boolean }) {
  const { t } = useTranslation("rentals");
  if (phone)
    return (
      <StatStrip
        phoneRow
        items={[
          {
            key: "pickups",
            label: t("today.pickupsShort"),
            value: counts.pickups_count,
          },
          {
            key: "returns",
            label: t("today.returnsShort"),
            value: counts.returns_count,
          },
          {
            key: "late",
            label: t("today.lateCount"),
            value: counts.late_count,
            tone: counts.late_count > 0 ? "danger" : "default",
          },
        ]}
      />
    );
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <CounterCard
        label={t("today.pickupsCount")}
        value={counts.pickups_count}
      />
      <CounterCard
        label={t("today.returnsCount")}
        value={counts.returns_count}
      />
      <CounterCard
        label={t("today.lateCount")}
        value={counts.late_count}
        danger={counts.late_count > 0}
      />
    </div>
  );
}

function CounterCard({
  label,
  value,
  danger,
}: {
  label: string;
  value: number;
  danger?: boolean;
}) {
  return (
    <Card
      className={
        danger
          ? "border-red-200 bg-red-50 px-4 py-4"
          : "bg-surface-card px-4 py-4"
      }
    >
      <span
        className={`text-xs ${danger ? "text-on-danger" : "text-on-muted"}`}
      >
        {label}
      </span>
      <span
        className={`block text-xl font-semibold ${danger ? "text-on-danger" : ""}`}
      >
        {value}
      </span>
    </Card>
  );
}

function Section({
  title,
  count,
  hidden,
  children,
}: {
  title: string;
  count?: number;
  hidden?: boolean;
  children: React.ReactNode;
}) {
  if (hidden) return null;
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface-card">
      <h2 className="border-b border-border px-4 py-3.5 text-sm md:text-base font-semibold">
        {title}
        {count ? <span className="ml-2 text-on-muted">{count}</span> : null}
      </h2>
      {children}
    </section>
  );
}

function BookingRow({
  item,
  late,
  lateMinutes,
  badge,
  timeOf = "start",
  action,
}: {
  item: TodayItem;
  late?: boolean;
  lateMinutes?: number;
  badge?: "RESERVED" | "PICKED_UP";
  /** Which moment the row leads with: pickup, return, or a missed due date. */
  timeOf?: "start" | "return" | "due";
  /** The write the row offers; a reader who may not write gets none. */
  action?: React.ReactNode;
}) {
  const { t } = useTranslation("rentals");
  const timezone = useOrganizationTimezone();
  const at = timeOf === "start" ? item.at : item.until;
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5 last:border-b-0">
      <span className="w-14 text-sm font-semibold text-on-muted">
        {formatDateInZone(at, timezone, { variant: "time" })}
      </span>
      <Link
        to={`/rentals/bookings/${item.booking_id}`}
        className="min-w-0 flex-[1_1_240px] no-underline"
      >
        <span className="block text-sm font-semibold text-on">{item.what}</span>
        <span className="block text-sm text-on-muted">
          {item.borrower_name}
          {timeOf === "due" && item.until
            ? ` · ${t("today.wasDue", {
                date: formatDateInZone(item.until, timezone, {
                  variant: "datetime",
                }),
              })}`
            : item.until && timeOf !== "due"
              ? ` · ${t("today.untilShort", {
                  date: formatDateInZone(item.until, timezone),
                })}`
              : ""}
        </span>
      </Link>
      {badge ? (
        <BookingStateBadge
          status={badge}
          isLate={late}
          lateMinutes={lateMinutes}
        />
      ) : (
        <BookingStateBadge
          status="PICKED_UP"
          isLate={late}
          lateMinutes={lateMinutes}
        />
      )}
      {action}
    </div>
  );
}
