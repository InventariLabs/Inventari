import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { CalendarClock, Printer, RotateCcw, XCircle } from "lucide-react";

import {
  BreakableEmail,
  ConfirmDialog,
  LoadingSpinner,
  PageActions,
  type PageAction,
  QueryError,
  ReadOnlyNotice,
  RecordNotFound,
  StaleRecordNotice,
  downloadBlob,
  isNotFoundError,
  useBackToScreen,
  useCanWrite,
  useModulePageHeader,
  useRecordOnPhone,
} from "@/module-sdk";

import { rentalsApi, type Booking } from "../api/rentals";
import { BookingAgreement } from "../components/BookingAgreement";
import { BookingAxis } from "../components/BookingAxis";
import { BookingBill } from "../components/BookingBill";
import { BookingChecklist } from "../components/BookingChecklist";
import { BookingHistory } from "../components/BookingHistory";
import { BookingStages } from "../components/BookingStages";
import { BookingStateBadge } from "../components/BookingStateBadge";
import { ExtendSheet } from "../components/ExtendSheet";
import { useMoneySteps } from "../hooks/useMoneySteps";
import {
  invalidateHandOut,
  useBooking,
  useCancelBooking,
} from "../hooks/useRentals";
import { queryKeys } from "../queryKeys";

const BOOKINGS = "/rentals/bookings";

export default function BookingDetailPage() {
  const { t } = useTranslation("rentals");
  const { id } = useParams<{ id: string }>();
  const { setHeader } = useModulePageHeader();
  const booking = useBooking(id);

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
    return <RecordNotFound title={t("detail.notFound")} backTo={BOOKINGS} />;
  }
  return (
    <div className="flex flex-col gap-4">
      <ReadOnlyNotice module="rentals" />
      <StaleRecordNotice
        error={booking.error}
        onRetry={() => void booking.refetch()}
      />
      <BookingRecord booking={booking.data} />
    </div>
  );
}

function BookingRecord({ booking }: { booking: Booking }) {
  const { t } = useTranslation("rentals");
  const qc = useQueryClient();
  const navigate = useNavigate();
  const canWrite = useCanWrite("rentals");
  const onPhone = useRecordOnPhone();
  const [extending, setExtending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const cancel = useCancelBooking();
  const money = useMoneySteps(booking, canWrite);
  const { print, printing, printFailed } = useBookingPrint(booking.id);
  const refresh = () =>
    qc.invalidateQueries({ queryKey: queryKeys.rentals.all });
  const extend = () => setExtending(true);

  useBookingHeader(booking, canWrite, {
    print,
    printing,
    extend,
    cancel: () => setCancelling(true),
  });

  const { borrower_email: email, borrower_phone: phone, charges } = booking;
  return (
    <>
      {onPhone && (email || phone) ? (
        <p className="-mt-2 mb-0 break-words text-sm text-on-muted">
          {email ? <BreakableEmail email={email} /> : null}
          {email && phone ? " · " : null}
          {phone ? <span className="whitespace-nowrap">{phone}</span> : null}
        </p>
      ) : null}
      {onPhone ? <BookingStages booking={booking} stacked /> : null}
      {printFailed ? (
        <p role="alert" className="m-0 text-sm text-on-danger">
          {t("detail.printFailed")}
        </p>
      ) : null}
      <BookingAxis booking={booking} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px] 2xl:grid-cols-[minmax(0,1fr)_460px]">
        <BookingChecklist
          booking={booking}
          canWrite={canWrite}
          money={money}
          onExtend={extend}
          onReturned={() => invalidateHandOut(qc)}
          pickList={{
            print: () => void print("pick"),
            printing: printing === "pick",
          }}
        />
        <div className="flex min-w-0 flex-col gap-4">
          {charges ? (
            <BookingBill
              booking={booking}
              charges={charges}
              canWrite={canWrite}
            />
          ) : null}
          {/* Before the hand-out the agreement is a step of the checklist. */}
          {charges && booking.status !== "RESERVED" ? (
            <BookingAgreement
              booking={booking}
              charges={charges}
              canWrite={canWrite}
            />
          ) : null}
          <BookingHistory booking={booking} />
        </div>
      </div>
      {money.dialogs}
      {extending ? (
        <ExtendSheet
          booking={booking}
          onClose={() => setExtending(false)}
          onDone={async () => {
            setExtending(false);
            await refresh();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={cancelling}
        title={t("detail.cancelConfirmTitle")}
        message={t("detail.cancelConfirmMessage")}
        confirmLabel={t("detail.cancel")}
        cancelLabel={t("detail.keepBooking")}
        variant="warning"
        onConfirm={() =>
          cancel.mutateAsync(booking.id).then(() => navigate("/rentals"))
        }
        onCancel={() => setCancelling(false)}
      />
    </>
  );
}

interface HeaderActions {
  print: (kind: PrintKind) => Promise<void>;
  printing: PrintKind | null;
  extend: () => void;
  cancel: () => void;
}

/** The booking's name, state and stages, with what can be done beside its checklist. */
function useBookingHeader(
  booking: Booking,
  canWrite: boolean,
  on: HeaderActions,
) {
  const { t } = useTranslation("rentals");
  const { setHeader } = useModulePageHeader();
  const onPhone = useRecordOnPhone();
  const back = useBackToScreen(BOOKINGS);
  // The header keeps the functions of the render that set it.
  const latest = useRef({ on, back });
  useEffect(() => {
    latest.current = { on, back };
  });
  const { printing } = on;

  useEffect(() => {
    const { borrower_email: email, borrower_phone: phone, charges } = booking;
    setHeader({
      title: booking.borrower_name,
      statusBadge: (
        <BookingStateBadge
          status={booking.status}
          isLate={booking.is_late}
          lateMinutes={booking.late_minutes}
        />
      ),
      // A phone's page writes the address itself, where it can wrap at its dots.
      subtitle: onPhone
        ? undefined
        : [email, phone].filter(Boolean).join(" · ") || undefined,
      parent: {
        label: [t("tabs.bookings"), charges?.agreement_number]
          .filter(Boolean)
          .join(" · "),
        to: BOOKINGS,
        onSelect: () => latest.current.back(),
      },
      steps: <BookingStages booking={booking} />,
      actions: (
        <PageActions
          size="default"
          actions={headerActions(t, booking, canWrite, {
            print: (kind) => latest.current.on.print(kind),
            printing,
            extend: () => latest.current.on.extend(),
            cancel: () => latest.current.on.cancel(),
          })}
        />
      ),
    });
  }, [setHeader, t, booking, canWrite, onPhone, printing]);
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

/** What stands beside the checklist, whose main step is in the checklist itself. */
function headerActions(
  t: TFunction<"rentals">,
  booking: Booking,
  canWrite: boolean,
  on: HeaderActions,
): PageAction[] {
  const actions: PageAction[] = [];
  const reserved = booking.status === "RESERVED";
  const out = booking.status === "PICKED_UP";
  if (canWrite && booking.can_cancel) {
    actions.push({
      id: "cancel",
      label: t("detail.cancel"),
      menuIcon: <XCircle size={16} />,
      variant: "ghost",
      destructive: true,
      onSelect: on.cancel,
    });
  }
  // On a phone it stands beside the checklist's main button; without one, in the menu.
  if (reserved && !(canWrite && booking.can_pickup)) {
    actions.push({
      id: "pickList",
      label: t("detail.printPickList"),
      icon: <Printer size={16} />,
      only: "phone",
      isLoading: on.printing === "pick",
      onSelect: () => void on.print("pick"),
    });
  }
  if (out || booking.status === "RETURNED") {
    actions.push({
      id: "handover",
      label: t("detail.printHandover"),
      icon: <Printer size={16} />,
      variant: "outline",
      isLoading: on.printing === "handover",
      onSelect: () => void on.print("handover"),
    });
  }
  // Past its window, extending is the checklist's main step; while the equipment is
  // out, a phone has it beside the return.
  if (canWrite && booking.can_extend && !(reserved && !booking.can_pickup)) {
    actions.push({
      id: "extend",
      label: t("detail.extend"),
      menuIcon: <CalendarClock size={16} />,
      variant: "outline",
      only: out ? "wide" : undefined,
      onSelect: on.extend,
    });
  }
  if (canWrite && !reserved && !out) {
    actions.push({
      id: "bookAgain",
      label: t("detail.bookAgain"),
      icon: <RotateCcw size={16} />,
      variant: "outline",
      to: `/rentals/bookings/new?from=${booking.id}`,
    });
  }
  return actions;
}
