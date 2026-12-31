import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CalendarPlus, Plus, SearchX } from "lucide-react";

import {
  EmptyState,
  Input,
  NativeSelect,
  PHONE_QUERY,
  Pagination,
  PhoneList,
  PhoneListRow,
  PhoneListTop,
  QueryResult,
  ReadOnlyNotice,
  buttonVariants,
  formatDateInZone,
  useCanWrite,
  useMediaQuery,
  useModulePageHeader,
  useOrganizationTimezone,
  PageActions,
} from "@/module-sdk";

import { BookingStateBadge } from "../components/BookingStateBadge";
import { useBookings } from "../hooks/useRentals";

const PAGE_SIZE = 25;

export default function BookingsPage() {
  const { t } = useTranslation("rentals");
  const { setHeader } = useModulePageHeader();
  const timezone = useOrganizationTimezone();
  const canWrite = useCanWrite("rentals");
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [offset, setOffset] = useState(0);
  const [params, setParams] = useSearchParams();
  const partnerId = params.get("partner_id") ?? undefined;
  const itemId = params.get("item_id") ?? undefined;
  const filtered = Boolean(search.trim() || status || partnerId || itemId);
  const bookings = useBookings({
    search: search.trim() || undefined,
    status: status || undefined,
    partner_id: partnerId,
    item_id: itemId,
    limit: PAGE_SIZE,
    offset,
  });

  useEffect(() => {
    setHeader({
      title: t("title"),
      actions: canWrite ? (
        <PageActions
          size="default"
          actions={[
            {
              id: "new",
              label: t("today.newBooking"),
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              to: "/rentals/bookings/new",
            },
          ]}
        />
      ) : undefined,
    });
  }, [setHeader, t, canWrite]);

  const onSearch = (value: string) => {
    setOffset(0);
    setSearch(value);
  };
  const statusField = (
    <NativeSelect
      label={t("bookings.status")}
      value={status}
      onChange={(event) => {
        setOffset(0);
        setStatus(event.target.value);
      }}
    >
      <option value="">{t("bookings.all")}</option>
      <option value="RESERVED">{t("status.reserved")}</option>
      <option value="PICKED_UP">{t("status.picked_up")}</option>
      <option value="RETURNED">{t("status.returned")}</option>
      <option value="CANCELLED">{t("status.cancelled")}</option>
    </NativeSelect>
  );
  const period = (booking: { starts_at: string; ends_at: string }) => {
    const moment = (at: string) =>
      `${formatDateInZone(at, timezone)} ${formatDateInZone(at, timezone, {
        variant: "time",
      })}`;
    return `${moment(booking.starts_at)} – ${moment(booking.ends_at)}`;
  };
  // Another screen's link narrows the list to one partner or unit.
  const linkedTo = itemId
    ? t("bookings.itemFilter")
    : partnerId
      ? t("bookings.partnerFilter")
      : null;
  const total = bookings.data?.total;
  const noneYet = !filtered && bookings.isSuccess && total === 0;

  return (
    <div className="flex flex-col gap-2 md:gap-5">
      <ReadOnlyNotice module="rentals" />
      {isPhone && !noneYet ? (
        <PhoneListTop
          search={{
            value: search,
            onChange: onSearch,
            placeholder: t("bookings.search"),
            maxLength: 200,
          }}
          sheet={{
            activeCount: [status, linkedTo].filter(Boolean).length,
            onClear: () => {
              setOffset(0);
              setStatus("");
              setParams({});
            },
            children: statusField,
          }}
          summary={
            total === undefined
              ? undefined
              : linkedTo
                ? `${linkedTo}: ${total}`
                : t("bookings.count", { count: total })
          }
        />
      ) : null}
      {!isPhone && linkedTo ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-raised px-3 py-2 text-sm">
          <span>{linkedTo}</span>
          <Link to="/rentals/bookings" className="text-on-primary underline">
            {t("bookings.clearFilter")}
          </Link>
        </div>
      ) : null}
      {!isPhone && (
        <div className="flex items-end gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <Input
              type="search"
              label={t("bookings.search")}
              value={search}
              maxLength={200}
              onChange={(event) => onSearch(event.target.value)}
            />
          </div>
          <div className="w-48">{statusField}</div>
        </div>
      )}

      <QueryResult query={bookings}>
        {(page) => (
          <>
            {page.items.length === 0 && !filtered ? (
              <EmptyState
                icon={CalendarPlus}
                title={t("bookings.nothingYet")}
                description={
                  canWrite
                    ? t("bookings.nothingYetHint")
                    : t("bookings.nothingYetHintReadOnly")
                }
                primaryAction={
                  canWrite ? (
                    <Link
                      to="/rentals/bookings/new"
                      className={buttonVariants({ variant: "outline" })}
                    >
                      {t("today.newBooking")}
                    </Link>
                  ) : undefined
                }
              />
            ) : page.items.length === 0 ? (
              <EmptyState
                icon={SearchX}
                title={t("bookings.empty")}
                description={
                  canWrite
                    ? t("bookings.emptyHint")
                    : t("bookings.emptyHintReadOnly")
                }
              />
            ) : isPhone ? (
              <PhoneList>
                {page.items.map((booking) => (
                  <PhoneListRow
                    key={booking.id}
                    title={booking.borrower_name}
                    to={`/rentals/bookings/${booking.id}`}
                    badges={
                      <BookingStateBadge
                        status={booking.status}
                        isLate={booking.is_late}
                        lateMinutes={booking.late_minutes}
                      />
                    }
                  >
                    <div className="mt-0.5 text-xs text-on-muted">
                      {booking.summary && (
                        <p className="break-words">{booking.summary}</p>
                      )}
                      <p>{period(booking)}</p>
                    </div>
                  </PhoneListRow>
                ))}
              </PhoneList>
            ) : (
              <div className="overflow-hidden rounded-xl border border-border bg-surface-card">
                {page.items.map((booking) => (
                  <Link
                    key={booking.id}
                    to={`/rentals/bookings/${booking.id}`}
                    className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5 text-inherit no-underline -outline-offset-2 last:border-b-0 hover:bg-surface-raised"
                  >
                    <div className="min-w-0 flex-[1_1_240px]">
                      <span className="block text-sm font-semibold">
                        {booking.borrower_name}
                      </span>
                      <span className="block text-sm text-on-muted">
                        {booking.summary}
                      </span>
                    </div>
                    <span className="text-sm text-on-secondary">
                      {period(booking)}
                    </span>
                    <BookingStateBadge
                      status={booking.status}
                      isLate={booking.is_late}
                      lateMinutes={booking.late_minutes}
                    />
                  </Link>
                ))}
              </div>
            )}
            <Pagination
              skip={offset}
              limit={PAGE_SIZE}
              total={page.total}
              onPrev={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              onNext={() => setOffset(offset + PAGE_SIZE)}
              onPageChange={setOffset}
            />
          </>
        )}
      </QueryResult>
    </div>
  );
}
