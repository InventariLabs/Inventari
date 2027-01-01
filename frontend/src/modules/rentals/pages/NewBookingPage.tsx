import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PackageOpen } from "lucide-react";

import {
  ActionBar,
  Button,
  EmptyState,
  LoadingSpinner,
  PARTNER_TYPES,
  ReadOnlyNotice,
  buttonVariants,
  useBackToScreen,
  useCanWrite,
  useModulePageHeader,
  usePartnerPicker,
  useRecordOnPhone,
  useScannerInput,
} from "@/module-sdk";

import type { Booking } from "../api/rentals";
import { BorrowerSection } from "../components/BorrowerSection";
import { ChoicesFailed } from "../components/ChoicesFailed";
import { NewBookingBill, type BillRow } from "../components/NewBookingBill";
import { PassAnswerSheet } from "../components/PassAnswerSheet";
import { PeriodCard } from "../components/PeriodCard";
import { amountsOf } from "../components/PriceSection";
import { RequestHint, suggestedBy } from "../components/RequestHint";
import { Shelf } from "../components/Shelf";
import { useBookingCheckOf } from "../hooks/useBookingCheckOf";
import { useBookingDraft, useDraftGuard } from "../hooks/useBookingDraft";
import type { useBookingPrices } from "../hooks/useBookingPrices";
import { useBookingRequest } from "../hooks/useBookingRequest";
import {
  useBooking,
  useCatalogue,
  useCreateBooking,
  useMembers,
} from "../hooks/useRentals";
import { useMoney } from "../lib/money";
import {
  ALL_TAB,
  lineId,
  mostOf,
  shelfOf,
  thingByCode,
  type LineDraft,
  type Shelf as ShelfData,
} from "../lib/shelf";

const BOOKINGS = "/rentals/bookings";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** What stands between the form and a booking, in the order it is filled in. */
function footerMessage(
  t: Translate,
  state: {
    noEquipment: boolean;
    borrowerReady: boolean;
    borrowerListFailed: boolean;
    windowComplete: boolean;
    windowReady: boolean;
    lineChosen: boolean;
    failingLine?: string;
    checkFailed: boolean;
    forbidden: boolean;
    checking: boolean;
    priceReady: boolean;
  },
): string {
  // First, because nothing can be booked whatever the reader fills in.
  if (state.noEquipment) return t("form.needEquipment");
  if (!state.borrowerReady) {
    // Nobody can be picked from a list that did not load.
    return state.borrowerListFailed
      ? t("errors.loadChoices")
      : t("form.needBorrower");
  }
  if (!state.windowComplete) return t("form.needPeriod");
  if (!state.windowReady) return t("form.needWindow");
  if (!state.lineChosen) return t("form.needLine");
  if (state.failingLine !== undefined)
    return t("form.fixLine", { line: state.failingLine });
  // A permission refusal is final: do not offer "try again".
  if (state.forbidden) return t("errors.noWrite");
  if (state.checkFailed) return t("errors.checkFailed");
  if (state.checking) return t("form.checking");
  if (!state.priceReady) return t("price.needReason");
  return "";
}

function billRows(
  lines: LineDraft[],
  shelf: ShelfData,
  listed: boolean,
  failureOf: ReturnType<typeof useBookingCheckOf>["failureOf"],
): BillRow[] {
  return lines.map((line) => {
    const thing = shelf.byId.get(lineId(line));
    return {
      line,
      name: thing?.name ?? line.name ?? "",
      mark: thing?.kind === "asset" ? thing.detail : null,
      gone: listed && !thing,
      failure: failureOf(line.key),
    };
  });
}

type Due = { total?: string; deposit?: string };

/** What the booking comes to, as it is read; empty where nothing is priced. */
function dueOf(
  { prices, manual }: ReturnType<typeof useBookingPrices>,
  money: ReturnType<typeof useMoney>,
): Due {
  if (!prices) return {};
  const { total, deposit } = amountsOf(prices, manual);
  return {
    total: money(total, prices.currency),
    deposit: deposit > 0 ? money(deposit, prices.currency) : undefined,
  };
}

/** The docked bar of a phone: on to the bill, and there the booking itself. */
function PhoneBar({
  billStep,
  onStep,
  count,
  due,
  statusLine,
  book,
}: {
  billStep: boolean;
  onStep: (bill: boolean) => void;
  /** How many things are chosen. */
  count: number;
  due: Due;
  statusLine: ReactNode;
  book: ComponentProps<typeof ActionBar>["next"];
}) {
  const { t } = useTranslation("rentals");
  if (billStep) {
    return (
      <ActionBar
        next={book}
        second={{ label: t("form.back"), onClick: () => onStep(false) }}
      >
        {statusLine}
      </ActionBar>
    );
  }
  return (
    <ActionBar
      next={{
        label: t("form.toBill"),
        onClick: () => onStep(true),
        disabled: count === 0,
      }}
    >
      <p role="status" className="m-0 text-sm tabular-nums">
        {t("form.things", { count })}
        {due.total ? ` · ${due.total}` : ""}
        {due.deposit ? (
          <span className="block text-xs text-on-muted">
            {t("price.deposit")} {due.deposit}
          </span>
        ) : null}
      </p>
    </ActionBar>
  );
}

/** Why the form is already filled: the booking it repeats. */
function BookAgainHint({ booking }: { booking?: Booking }) {
  const { t } = useTranslation("rentals");
  if (!booking) return null;
  return (
    <p className="m-0 rounded-lg bg-blue-50 p-3 text-sm text-on-info">
      {t("form.bookAgainHint", { name: booking.borrower_name })}
    </p>
  );
}

function NoEquipment() {
  const { t } = useTranslation("rentals");
  return (
    <EmptyState
      variant="compact"
      icon={PackageOpen}
      title={t("form.noEquipment")}
      description={t("form.noEquipmentHint")}
      primaryAction={
        <Link
          to="/equipment/add"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          {t("form.addEquipment")}
        </Link>
      }
    />
  );
}

/** The things to take, or what stands in their place. */
function Things({
  noEquipment,
  isLoading,
  ...shelf
}: { noEquipment: boolean; isLoading: boolean } & ComponentProps<
  typeof Shelf
>) {
  if (noEquipment) return <NoEquipment />;
  if (isLoading) return <LoadingSpinner />;
  return <Shelf {...shelf} />;
}

export default function NewBookingPage() {
  const { t } = useTranslation("rentals");
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const fromId = searchParams.get("from") ?? undefined;
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("rentals");
  const money = useMoney();
  const source = useBooking(fromId);
  const fromRequest = useBookingRequest(searchParams.get("request"));
  const draft = useBookingDraft(fromId, source.data, fromRequest.waiting);
  const { startsAt, endsAt, lines } = draft;
  const windowReady = new Date(endsAt) > new Date(startsAt);
  const catalogue = useCatalogue(startsAt, endsAt, windowReady && canWrite);
  const members = useMembers();
  const partnerPicker = usePartnerPicker(
    PARTNER_TYPES,
    draft.partnerId || undefined,
  );
  const check = useBookingCheckOf(startsAt, endsAt, lines);
  const create = useCreateBooking();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState(ALL_TAB);
  // A phone takes the two halves one after the other.
  const phone = useRecordOnPhone();
  const [billStep, setBillStep] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const shelf = useMemo(() => shelfOf(catalogue.data), [catalogue.data]);
  useDraftGuard(draft, check.price.manual, create.isSuccess);

  const back = useBackToScreen(BOOKINGS);
  // The header keeps the function of the render that set it.
  const latestBack = useRef(back);
  useEffect(() => {
    latestBack.current = back;
  });
  useEffect(() => {
    setHeader({
      title: t("form.newTitle"),
      parent: {
        label: t("tabs.bookings"),
        to: BOOKINGS,
        onSelect: () => latestBack.current(),
      },
    });
  }, [setHeader, t]);

  /** A label scanned or typed whole takes its thing; anything else is searched. */
  function take(code: string) {
    const thing = thingByCode(shelf, code);
    if (thing) {
      const taken =
        lines.find((line) => lineId(line) === thing.id)?.quantity ?? 0;
      if (taken < mostOf(shelf, thing, lines)) {
        draft.setQuantity(thing, taken + 1);
        setSearch("");
        return;
      }
    }
    setTab(ALL_TAB);
    setSearch(code);
  }
  useScannerInput(take, { enabled: canWrite });

  function goTo(bill: boolean) {
    setBillStep(bill);
    top.current?.scrollIntoView?.({ block: "start" });
  }

  const partnerList = {
    isError: partnerPicker.error != null,
    error: partnerPicker.error,
    refetch: partnerPicker.retry,
  };
  const borrowerReady = Boolean(
    draft.who === "partner" ? draft.partnerId : draft.memberId,
  );
  const listed = Boolean(catalogue.data);
  const noEquipment = catalogue.data?.entries.length === 0;
  const rows = billRows(lines, shelf, listed, check.failureOf);
  const failing = rows.find((row) => row.gone || row.failure);
  const { price } = check;
  const canSave =
    borrowerReady && !failing && check.ok && price.ready && !create.isPending;
  const status = footerMessage(t, {
    noEquipment,
    borrowerReady,
    borrowerListFailed: {
      partner: partnerList.isError,
      member: members.isError,
    }[draft.who],
    windowComplete: Boolean(startsAt && endsAt),
    windowReady,
    lineChosen: lines.length > 0,
    failingLine: failing?.name,
    checkFailed: check.failed,
    forbidden: check.forbidden,
    checking: check.checking,
    priceReady: price.ready,
  });
  const due = dueOf(price, money);
  const bookLabel = due.total
    ? t("form.saveAmount", { amount: due.total })
    : t("form.save");

  function save() {
    if (!canSave) return;
    const requestId = fromRequest.idOf(draft.prefilledFrom);
    create.mutate(
      {
        starts_at: startsAt,
        ends_at: endsAt,
        note: draft.note.trim() || undefined,
        borrower_partner_id:
          draft.who === "partner" ? draft.partnerId : undefined,
        borrower_user_id: draft.who === "member" ? draft.memberId : undefined,
        lines: check.lines,
        ...price.fields,
        request_id: requestId,
      },
      {
        onSuccess: (booking) => {
          if (requestId) fromRequest.accept(booking.id);
          else navigate("/rentals");
        },
      },
    );
  }

  // An account that cannot book is told before it fills anything in.
  if (!canWrite) {
    return (
      <ReadOnlyNotice
        module="rentals"
        instead={{ to: BOOKINGS, label: t("tabs.bookings") }}
      />
    );
  }

  if (fromRequest.toPassOn) {
    return (
      <PassAnswerSheet
        answer={fromRequest.toPassOn}
        onClose={fromRequest.openBooking}
      />
    );
  }

  const showThings = !phone || !billStep;
  const showBill = !phone || billStep;
  const statusLine = (
    <p role="status" className="m-0 text-xs text-on-secondary empty:hidden">
      {status}
    </p>
  );

  return (
    <div ref={top} className="flex flex-col gap-4 md:gap-6">
      <ChoicesFailed choices={[catalogue, members, partnerList]} />
      <BookAgainHint booking={source.data} />
      <RequestHint request={fromRequest.request} />
      <div hidden={!showThings}>
        <PeriodCard
          period={draft.period}
          startsAt={startsAt}
          endsAt={endsAt}
          onChange={draft.setPeriod}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start 2xl:grid-cols-[minmax(0,1fr)_460px]">
        {/* Both halves stay mounted: what is half typed outlives a step. */}
        <div hidden={!showThings}>
          <Things
            noEquipment={noEquipment}
            isLoading={catalogue.isLoading}
            shelf={shelf}
            catalogue={catalogue.data}
            lines={lines}
            startsAt={startsAt}
            search={search}
            onSearch={setSearch}
            tab={tab}
            onTab={setTab}
            onCode={take}
            onQuantity={draft.setQuantity}
          />
        </div>
        <div hidden={!showBill}>
          <NewBookingBill
            borrower={
              <BorrowerSection
                who={draft.who}
                onWho={draft.setWho}
                partnerId={draft.partnerId}
                onPartnerId={draft.setPartnerId}
                memberId={draft.memberId}
                onMemberId={draft.setMemberId}
                onClientDraft={draft.setClientDraft}
                partners={partnerPicker.options}
                partnersLoading={partnerPicker.loading}
                partnersFailure={partnerPicker.failure}
                onPartnerSearch={partnerPicker.setSearch}
                members={members.data ?? []}
                suggested={suggestedBy(fromRequest.waiting)}
              />
            }
            rows={rows}
            price={price}
            note={draft.note}
            onNote={draft.setNote}
            onUpdate={draft.updateLine}
            onRemove={draft.removeLine}
            onMoveWindow={draft.moveTo}
            footer={
              phone ? null : (
                <div className="flex flex-col gap-2">
                  {statusLine}
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    disabled={!canSave}
                    isLoading={create.isPending}
                    onClick={save}
                  >
                    {bookLabel}
                  </Button>
                </div>
              )
            }
          />
        </div>
      </div>
      {phone ? (
        <PhoneBar
          billStep={billStep}
          onStep={goTo}
          count={lines.reduce((sum, line) => sum + line.quantity, 0)}
          due={due}
          statusLine={statusLine}
          book={{
            label: bookLabel,
            onClick: save,
            disabled: !canSave,
            isLoading: create.isPending,
          }}
        />
      ) : null}
    </div>
  );
}
