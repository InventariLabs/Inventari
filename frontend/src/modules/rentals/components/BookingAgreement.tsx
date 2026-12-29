import { useState } from "react";
import { useTranslation } from "react-i18next";

import { BreakableEmail, Button } from "@/module-sdk";

import { rentalsApi, type Booking, type Charges } from "../api/rentals";
import { useBookingDates } from "../hooks/useBookingDates";
import { usePaperPrint } from "../hooks/usePaperPrint";
import { useBookingWrite } from "../hooks/useRentals";
import { AdditionalTermsSheet } from "./AdditionalTermsSheet";
import { CheckRow } from "./ChecklistCard";
import { TermsText } from "./TermsText";

/** Where the client's confirmation stands. */
function AgreementState({
  charges,
  address,
}: {
  charges: Charges;
  address: string | null | undefined;
}) {
  const { t } = useTranslation("rentals");
  const { day } = useBookingDates();
  if (charges.confirmed_at) {
    return t("papers.confirmed", { date: day(charges.confirmed_at) });
  }
  if (!address) return t("papers.noEmail");
  if (!charges.link_sent_at) return t("checklist.linkNotSent");
  return (
    <>
      {t("papers.linkSent", { date: day(charges.link_sent_at) })}
      {" · "}
      <BreakableEmail email={address} />
    </>
  );
}

/**
 * The agreement, the client's confirmation of it and what was added to it: a step of
 * the checklist before the hand-out, a card of its own from then on.
 */
export function BookingAgreement({
  booking,
  charges,
  canWrite,
}: {
  booking: Booking;
  charges: Charges;
  canWrite: boolean;
}) {
  const { t } = useTranslation("rentals");
  const [editing, setEditing] = useState(false);
  const { print, printing, printFailed } = usePaperPrint(booking.id, charges);
  const sendLink = useBookingWrite(() =>
    rentalsApi.sendAgreementLink(booking.id),
  );
  const isStep = booking.status === "RESERVED";
  // What the client confirmed is kept as it was.
  const canChange =
    canWrite && booking.status !== "CANCELLED" && !charges.confirmed_at;
  const address = charges.link_sent_to ?? booking.borrower_email;

  const note = (
    <>
      {isStep ? `${charges.agreement_number} · ` : null}
      <AgreementState charges={charges} address={address} />
      {isStep && !charges.confirmed_at
        ? ` · ${t("checklist.notBlocking")}`
        : null}
      {charges.changed_since_confirmation ? (
        <span className="block text-on-warning">
          {t("papers.changedSince")}
        </span>
      ) : null}
      {charges.problem_message ? (
        <span className="block text-on-warning">
          {t("papers.problem", { message: charges.problem_message })}
        </span>
      ) : null}
    </>
  );
  const buttons = (
    <>
      {canChange && !charges.additional_terms ? (
        <Button type="button" variant="ghost" onClick={() => setEditing(true)}>
          {t("papers.addAdditional")}
        </Button>
      ) : null}
      <Button
        type="button"
        variant="outline"
        isLoading={printing === "agreement"}
        onClick={() => void print("agreement")}
      >
        {t("papers.printAgreement")}
      </Button>
      {canChange ? (
        <Button
          type="button"
          variant="outline"
          isLoading={sendLink.isPending}
          onClick={() => sendLink.mutate(undefined)}
        >
          {t("papers.sendLink")}
        </Button>
      ) : null}
    </>
  );
  const more = (
    <>
      {charges.additional_terms ? (
        <div className="flex flex-col items-start gap-1">
          <div className="flex w-full items-center justify-between gap-3">
            <span className="text-xs font-medium text-on-muted">
              {t("papers.additional")}
            </span>
            {canChange ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setEditing(true)}
              >
                {t("papers.editAdditional")}
              </Button>
            ) : null}
          </div>
          <TermsText html={charges.additional_terms} />
        </div>
      ) : null}
      {printFailed ? (
        <p role="alert" className="m-0 text-sm text-on-danger">
          {t("detail.printFailed")}
        </p>
      ) : null}
      {editing ? (
        <AdditionalTermsSheet
          booking={booking}
          initial={charges.additional_terms ?? ""}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </>
  );

  if (isStep) {
    return (
      <CheckRow
        testId="booking-papers"
        done={Boolean(charges.confirmed_at)}
        title={
          charges.confirmed_at
            ? t("checklist.agreementConfirmed")
            : t("checklist.agreementToConfirm")
        }
        note={note}
        actions={buttons}
      >
        {more}
      </CheckRow>
    );
  }
  return (
    <section
      data-testid="booking-papers"
      className="flex flex-col gap-3 rounded-xl border border-border bg-surface-card p-4 md:px-5"
    >
      <div>
        <h2 className="m-0 text-base font-semibold">
          {t("papers.agreement", { number: charges.agreement_number })}
        </h2>
        <div className="text-xs text-on-muted [overflow-wrap:anywhere]">
          {note}
        </div>
      </div>
      {more}
      <div className="flex flex-wrap justify-end gap-2">{buttons}</div>
    </section>
  );
}
