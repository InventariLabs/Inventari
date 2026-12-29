import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Printer } from "lucide-react";

import {
  BreakableEmail,
  Button,
  DiscardDraftDialog,
  LineRow,
  RecordFrame,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  downloadBlob,
  formatDateInZone,
  useDiscardGuard,
  useOrganizationTimezone,
  useRecordOnPhone,
} from "@/module-sdk";

import {
  rentalsApi,
  type Booking,
  type Charges,
  type PaperKind,
} from "../api/rentals";
import { useBookingWrite } from "../hooks/useRentals";
import { TermsEditor } from "./TermsEditor";
import { TermsText } from "./TermsText";
import { ACTION_COLUMN } from "./actionColumn";

/** The quote, the agreement and the client's confirmation of it. */
export function PapersCard({
  booking,
  charges,
  canWrite,
}: {
  booking: Booking;
  charges: Charges;
  canWrite: boolean;
}) {
  const { t, i18n } = useTranslation("rentals");
  const timezone = useOrganizationTimezone();
  const onPhone = useRecordOnPhone();
  const [editing, setEditing] = useState(false);
  const [printing, setPrinting] = useState<PaperKind | null>(null);
  const [printFailed, setPrintFailed] = useState(false);
  const sendLink = useBookingWrite(() =>
    rentalsApi.sendAgreementLink(booking.id),
  );
  const day = (at: string) => formatDateInZone(at, timezone);
  const open = canWrite && booking.status !== "CANCELLED";
  // What the client confirmed is kept as it was.
  const canChange = open && !charges.confirmed_at;

  async function print(kind: PaperKind) {
    setPrintFailed(false);
    setPrinting(kind);
    try {
      const blob = await rentalsApi.paper(booking.id, kind, i18n.language);
      const number =
        kind === "quote" ? charges.quote_number : charges.agreement_number;
      downloadBlob(blob, `${number.replaceAll("/", "-")}.pdf`);
    } catch {
      setPrintFailed(true);
    } finally {
      setPrinting(null);
    }
  }

  function printButton(kind: PaperKind) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        isLoading={printing === kind}
        onClick={() => void print(kind)}
      >
        <Printer className="mr-1.5 h-4 w-4" />
        {kind === "quote" ? t("papers.printQuote") : t("papers.printAgreement")}
      </Button>
    );
  }

  const quoteTitle = t("papers.quote", { number: charges.quote_number });
  const quoteDetail = t("papers.dated", { date: day(charges.issued_at) });
  const agreementTitle = t("papers.agreement", {
    number: charges.agreement_number,
  });
  const agreementDetail = (
    <>
      <span className="block">
        {charges.confirmed_at
          ? t("papers.confirmed", { date: day(charges.confirmed_at) })
          : t("papers.notConfirmed")}
      </span>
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
  const address = charges.link_sent_to ?? booking.borrower_email;
  const linkDetail = (
    <>
      {address ? <BreakableEmail email={address} /> : t("papers.noEmail")}
      {charges.link_sent_at ? (
        <span className="block">
          {t("papers.linkSent", { date: day(charges.link_sent_at) })}
        </span>
      ) : null}
    </>
  );
  const linkButton = canChange ? (
    <Button
      type="button"
      variant="outline"
      size={onPhone ? undefined : "sm"}
      className={onPhone ? "w-full" : undefined}
      isLoading={sendLink.isPending}
      onClick={() => sendLink.mutate(undefined)}
    >
      {onPhone ? t("papers.sendLinkFull") : t("papers.sendLink")}
    </Button>
  ) : null;
  const editButton = canChange ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => setEditing(true)}
    >
      {charges.additional_terms
        ? t("papers.editAdditional")
        : t("papers.addAdditional")}
    </Button>
  ) : null;
  const additional = charges.additional_terms ? (
    <TermsText html={charges.additional_terms} />
  ) : null;
  const failure = printFailed ? (
    <p role="alert" className="m-0 px-4 py-2 text-sm text-on-danger">
      {t("detail.printFailed")}
    </p>
  ) : null;
  const sheet = editing ? (
    <AdditionalTermsSheet
      booking={booking}
      initial={charges.additional_terms ?? ""}
      onClose={() => setEditing(false)}
    />
  ) : null;

  if (onPhone) {
    return (
      <RecordFrame title={t("papers.title")} data-testid="booking-papers">
        <LineRow name={quoteTitle} detail={quoteDetail}>
          {printButton("quote")}
        </LineRow>
        <LineRow name={agreementTitle} detail={agreementDetail}>
          {printButton("agreement")}
        </LineRow>
        {additional || editButton ? (
          <div className="flex flex-col items-start gap-2 py-3">
            <span className="text-sm font-semibold">
              {t("papers.additional")}
            </span>
            {additional}
            {editButton}
          </div>
        ) : null}
        {linkButton ? <div className="py-3">{linkButton}</div> : null}
        {failure}
        {sheet}
      </RecordFrame>
    );
  }

  return (
    <section
      data-testid="booking-papers"
      className="overflow-hidden rounded-xl border border-border bg-surface-card"
    >
      <h2 className="m-0 border-b border-border px-4 py-3.5 text-sm md:text-base font-semibold">
        {t("papers.title")}
      </h2>
      <div className="divide-y divide-border">
        <PaperRow
          title={quoteTitle}
          detail={quoteDetail}
          action={printButton("quote")}
        />
        <PaperRow
          title={agreementTitle}
          detail={agreementDetail}
          action={printButton("agreement")}
        />
        <PaperRow
          title={t("papers.confirmation")}
          detail={linkDetail}
          action={linkButton}
        />
        <PaperRow
          title={t("papers.additional")}
          detail={additional ?? t("papers.noAdditional")}
          action={editButton}
        />
      </div>
      {failure}
      {sheet}
    </section>
  );
}

function PaperRow({
  title,
  detail,
  action,
}: {
  title: string;
  detail: ReactNode;
  action: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium">{title}</div>
        <div className="text-xs text-on-muted [overflow-wrap:anywhere]">
          {detail}
        </div>
      </div>
      <div className={ACTION_COLUMN}>{action}</div>
    </div>
  );
}

/** Points added to this one agreement, after the company's terms. */
function AdditionalTermsSheet({
  booking,
  initial,
  onClose,
}: {
  booking: Booking;
  initial: string;
  onClose: () => void;
}) {
  const { t } = useTranslation("rentals");
  const [draft, setDraft] = useState<string | null>(null);
  const save = useBookingWrite((body: string) =>
    rentalsApi.setAdditionalTerms(booking.id, body),
  );
  const discard = useDiscardGuard(
    draft !== null,
    onClose,
    t("papers.additional"),
  );
  return (
    <Sheet
      open
      onClose={discard.requestClose}
      maxWidth="2xl"
      aria-label={t("papers.additional")}
    >
      <SheetHeader
        title={t("papers.additional")}
        onClose={discard.requestClose}
      />
      <SheetBody className="p-5">
        <TermsEditor
          label={t("papers.additional")}
          initial={initial}
          onChange={setDraft}
        />
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button
            type="button"
            variant="outline"
            onClick={discard.requestClose}
          >
            {t("form.cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={draft === null}
            isLoading={save.isPending}
            onClick={() =>
              save.mutate(draft ?? initial, { onSuccess: onClose })
            }
          >
            {t("price.save")}
          </Button>
        </SheetActions>
      </SheetFooter>
      <DiscardDraftDialog {...discard.dialogProps} />
    </Sheet>
  );
}
