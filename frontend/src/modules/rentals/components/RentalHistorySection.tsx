import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CalendarClock } from "lucide-react";

import {
  EmptyState,
  LoadingSpinner,
  QueryError,
  formatDateInZone,
  useOrganizationTimezone,
} from "@/module-sdk";

import type { BookingListParams, BookingListPage } from "../api/rentals";
import { useBookings } from "../hooks/useRentals";
import { BookingStateBadge } from "./BookingStateBadge";

type BookingRow = BookingListPage["items"][number];

/** How many bookings the card shows before the full list takes over. */
const ROW_LIMIT = 5;

interface RentalHistorySectionProps {
  /** Names the region for a screen reader — "Rental history — <subject>". */
  sectionLabel: string;
  heading: string;
  emptyTitle: string;
  params: BookingListParams;
  viewAllTo: string;
  /** An asset's card names who borrowed it; a partner's card is about them. */
  showBorrower?: boolean;
  /**
   * In the partner sheet the sheet's own name is the `h2`, so the section is
   * an `h3`; on an asset page the section is the first level of content.
   */
  headingLevel?: "h2" | "h3";
}

/**
 * A partner's or an asset's rentals, read through the module's own list.
 *
 * Shared by the two slots so the two cards cannot drift: the only differences
 * are the heading, the empty sentence, whether the borrower is named and the
 * address of the full list. The list itself stays the authority on history —
 * this card shows the loans out now, then the next few bookings, soonest
 * first, then the latest past ones, and opens it. The active ones are read on
 * their own, so the next pickup is on the card however many bookings come
 * after it. A handed-out loan stands apart from the reservations: it has
 * already started, so it is not upcoming.
 */
export function RentalHistorySection({
  sectionLabel,
  heading,
  emptyTitle,
  params,
  viewAllTo,
  showBorrower = false,
  headingLevel = "h2",
}: RentalHistorySectionProps) {
  const { t } = useTranslation("rentals");
  const timezone = useOrganizationTimezone();
  const next = useBookings({ ...params, when: "upcoming", limit: ROW_LIMIT });
  const before = useBookings({ ...params, when: "past", limit: ROW_LIMIT });
  const active = (next.data?.items ?? []).slice(0, ROW_LIMIT);
  const out = active.filter((row) => row.status === "PICKED_UP");
  const upcoming = active.filter((row) => row.status !== "PICKED_UP");
  const past = (before.data?.items ?? []).slice(0, ROW_LIMIT - active.length);
  const groups = [
    { key: "out", label: t("history.inProgress"), rows: out },
    { key: "upcoming", label: t("history.upcoming"), rows: upcoming },
    { key: "past", label: t("history.past"), rows: past },
  ].filter((group) => group.rows.length > 0);
  const rows = active.length + past.length;
  const failed = next.isError ? next : before.isError ? before : null;
  const Heading = headingLevel;
  const GroupHeading = headingLevel === "h2" ? "h3" : "h4";

  return (
    <section aria-label={sectionLabel} className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Heading className="text-sm md:text-base font-semibold text-on">
          {heading}
        </Heading>
        {rows > 0 && (
          <Link
            to={viewAllTo}
            className="text-sm font-medium text-on-primary hover:underline"
          >
            {t("history.viewAll")}
          </Link>
        )}
      </div>

      {failed ? (
        <QueryError
          error={failed.error}
          onRetry={() => {
            void next.refetch();
            void before.refetch();
          }}
        />
      ) : next.isLoading || before.isLoading ? (
        <LoadingSpinner />
      ) : rows === 0 ? (
        <EmptyState variant="compact" icon={CalendarClock} title={emptyTitle} />
      ) : (
        <div className="space-y-3">
          {groups.map((group) => (
            <div key={group.key} className="space-y-1.5">
              <GroupHeading className="text-xs font-medium uppercase tracking-wide text-on-muted">
                {group.label}
              </GroupHeading>
              <RentalRows
                rows={group.rows}
                showBorrower={showBorrower}
                timezone={timezone}
              />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function RentalRows({
  rows,
  showBorrower,
  timezone,
}: {
  rows: BookingRow[];
  showBorrower: boolean;
  timezone: string | undefined;
}) {
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
      {rows.map((row) => (
        <li key={row.id}>
          <Link
            to={`/rentals/bookings/${row.id}`}
            className="flex items-start justify-between gap-3 px-3 py-2.5 text-inherit no-underline hover:bg-surface-raised"
          >
            <span className="min-w-0 flex-1 text-sm">
              {showBorrower && (
                <span className="block font-medium text-on">
                  {row.borrower_name}
                </span>
              )}
              <span className="block text-on-secondary">{row.summary}</span>
              <span className="mt-0.5 block text-xs text-on-muted">
                {formatDateInZone(row.starts_at, timezone)}{" "}
                {formatDateInZone(row.starts_at, timezone, {
                  variant: "time",
                })}
                {" – "}
                {formatDateInZone(row.ends_at, timezone)}{" "}
                {formatDateInZone(row.ends_at, timezone, {
                  variant: "time",
                })}
              </span>
            </span>
            <span className="shrink-0">
              <BookingStateBadge
                status={row.status}
                isLate={row.is_late}
                lateMinutes={row.late_minutes}
              />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
