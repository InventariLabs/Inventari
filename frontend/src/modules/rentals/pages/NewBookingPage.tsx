import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import {
  Button,
  DiscardDraftDialog,
  Input,
  PARTNER_TYPES,
  ReadOnlyNotice,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  isForbiddenError,
  useCanWrite,
  useDiscardGuard,
  useModulePageHeader,
  useOrganizationTimezone,
  usePartnerPicker,
  hasHistoryToPop,
} from "@/module-sdk";

import type {
  AssetOption,
  Booking,
  BookingLineIn,
  CheckPrices,
  KitListRow,
  ModelOption,
} from "../api/rentals";
import {
  BorrowerSection,
  LinesSection,
  WindowSection,
  type LineDraft,
  type Who,
} from "../components/BookingFormSections";
import { ChoicesFailed } from "../components/ChoicesFailed";
import { PassAnswerSheet } from "../components/PassAnswerSheet";
import {
  linesAsked,
  RequestHint,
  suggestedBy,
} from "../components/RequestHint";
import { PriceSection } from "../components/PriceSection";
import { useBookingPrices } from "../hooks/useBookingPrices";
import { useBookingRequest } from "../hooks/useBookingRequest";
import {
  useBooking,
  useBookingCheck,
  useCreateBooking,
  useKits,
  useMembers,
  useModels,
  useRentalAssets,
} from "../hooks/useRentals";
import { addDays, isoDate, isoToWall, wallTimeToIso } from "../lib/datetime";

let nextKey = 1;

function todayPlus(days: number): string {
  const value = new Date();
  value.setDate(value.getDate() + days);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

function footerMessage(
  t: (key: string, options?: Record<string, unknown>) => string,
  state: {
    noEquipment: boolean;
    borrowerReady: boolean;
    borrowerListFailed: boolean;
    windowReady: boolean;
    lineChosen: boolean;
    failingLine?: { label: string };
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
  if (!state.windowReady) return t("form.needWindow");
  if (!state.lineChosen) return t("form.needLine");
  if (state.failingLine)
    return t("form.fixLine", { line: state.failingLine.label });
  // A permission refusal is final: do not offer "try again".
  if (state.forbidden) return t("errors.noWrite");
  if (state.checkFailed) return t("errors.checkFailed");
  if (state.checking) return t("form.checking");
  if (!state.priceReady) return t("price.needReason");
  return "";
}

type FleetList<T> = { data?: T[]; isError: boolean };

/** All three lists have answered, and every one is empty. */
function fleetIsEmpty(
  models: FleetList<ModelOption>,
  assets: FleetList<AssetOption>,
  kits: FleetList<KitListRow>,
): boolean {
  if (models.isError || assets.isError || kits.isError) return false;
  if (!models.data || !assets.data || !kits.data) return false;
  return (
    models.data.length === 0 &&
    assets.data.length === 0 &&
    kits.data.length === 0
  );
}

/** What a line asks the API for, or null while nothing is chosen on it. */
function payloadOf(line: LineDraft): BookingLineIn | null {
  if (line.kind === "model") {
    return line.model ? { model: line.model, quantity: line.quantity } : null;
  }
  if (line.kind === "asset") {
    return line.itemId ? { item_id: line.itemId, quantity: 1 } : null;
  }
  return line.kitId ? { kit_id: line.kitId } : null;
}

/**
 * The borrower kind of a booking, in the form's own vocabulary. A booking that
 * holds only a name asks for a client again.
 */
function whoOf(booking: Booking): Who {
  return booking.borrower_kind === "user" ? "member" : "partner";
}

/** Each line's price, by its place among the lines the check was asked about. */
function linePricesOf(
  lines: LineDraft[],
  chosen: { key: number }[],
  prices: CheckPrices | null,
) {
  return lines.map((line) => {
    const index = chosen.findIndex((entry) => entry.key === line.key);
    const price = prices?.lines.find((entry) => entry.index === index);
    return price && { price, currency: prices?.currency };
  });
}

/** A booking's lines as drafts: a kit's member lines collapse back into one kit line. */
function linesOf(booking: Booking): LineDraft[] {
  const result: LineDraft[] = [];
  const seenKits = new Set<string>();
  for (const line of booking.lines) {
    if (line.kit_id) {
      if (seenKits.has(line.kit_id)) continue;
      seenKits.add(line.kit_id);
      result.push({
        key: nextKey++,
        kind: "kit",
        model: "",
        itemId: "",
        kitId: line.kit_id,
        quantity: 1,
      });
    } else if (line.item_id) {
      result.push({
        key: nextKey++,
        kind: "asset",
        model: "",
        itemId: line.item_id,
        kitId: "",
        quantity: 1,
      });
    } else if (line.model) {
      result.push({
        key: nextKey++,
        kind: "model",
        model: line.model,
        itemId: "",
        kitId: "",
        quantity: line.quantity,
      });
    }
  }
  return result;
}

/** One week on from the booking, or tomorrow when that week has already passed. */
function bookAgainWindow(
  booking: Booking,
  timezone?: string,
): {
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
} {
  const start = isoToWall(booking.starts_at, timezone);
  const end = isoToWall(booking.ends_at, timezone);
  const shiftedStart = addDays(start.date, 7);
  const shiftedStartAt = wallTimeToIso(shiftedStart, start.time, timezone);
  if (new Date(shiftedStartAt).getTime() > Date.now()) {
    return {
      startDate: shiftedStart,
      startTime: start.time,
      endDate: addDays(end.date, 7),
      endTime: end.time,
    };
  }
  const duration =
    new Date(booking.ends_at).getTime() - new Date(booking.starts_at).getTime();
  const tomorrow = addDays(isoDate(new Date().toISOString(), timezone), 1);
  const nextStart = wallTimeToIso(tomorrow, start.time, timezone);
  const nextEnd = isoToWall(
    new Date(new Date(nextStart).getTime() + duration).toISOString(),
    timezone,
  );
  return {
    startDate: tomorrow,
    startTime: start.time,
    endDate: nextEnd.date,
    endTime: nextEnd.time,
  };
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

/**
 * Asks before a typed booking is dropped. What the form opened with, or was
 * filled with from another booking, is not typed.
 */
function useBookingDiscard({
  filled,
  clientDraft,
  saved,
  prefilled,
  close,
}: {
  /** The form's values in one text. */
  filled: string;
  /** The box for a new client holds something not added yet. */
  clientDraft: boolean;
  saved: boolean;
  /** The booking that filled the form; the values arrive with it. */
  prefilled: string | null;
  close: () => void;
}) {
  const { t } = useTranslation("rentals");
  const [start, setStart] = useState({ filled, prefilled });
  if (start.prefilled !== prefilled) setStart({ filled, prefilled });
  const dirty = start.prefilled === prefilled && start.filled !== filled;
  return useDiscardGuard(
    (dirty || clientDraft) && !saved,
    close,
    t("form.newTitle"),
  );
}

export default function NewBookingPage() {
  const { t } = useTranslation("rentals");
  const navigate = useNavigate();
  const location = useLocation();
  // Returns to the screen it was opened from; a push would let the back button reopen
  // the form.
  const close = () => {
    if (hasHistoryToPop(location)) navigate(-1);
    else navigate("/rentals", { replace: true });
  };
  const [searchParams] = useSearchParams();
  const fromId = searchParams.get("from") ?? undefined;
  const requestId = searchParams.get("request");
  const { setHeader } = useModulePageHeader();
  const timezone = useOrganizationTimezone();
  const canWrite = useCanWrite("rentals");
  const models = useModels();
  const assets = useRentalAssets("");
  const kits = useKits();
  const members = useMembers();
  const source = useBooking(fromId);
  const fromRequest = useBookingRequest(requestId);
  const waiting = fromRequest.waiting;
  const check = useBookingCheck();
  const create = useCreateBooking();

  const [who, setWho] = useState<Who>("partner");
  const [partnerId, setPartnerId] = useState("");
  const [memberId, setMemberId] = useState("");
  const [note, setNote] = useState("");
  const [clientDraft, setClientDraft] = useState(false);
  const [startDate, setStartDate] = useState(todayPlus(1));
  const [startTime, setStartTime] = useState("09:00");
  const [endDate, setEndDate] = useState(todayPlus(3));
  const [endTime, setEndTime] = useState("16:00");
  const [lines, setLines] = useState<LineDraft[]>([
    {
      key: nextKey++,
      kind: "model",
      model: "",
      itemId: "",
      kitId: "",
      quantity: 1,
    },
  ]);
  // "Book again" fills the form once, when the source booking arrives: a refetch must
  // not overwrite what was typed.
  const [prefilledFrom, setPrefilledFrom] = useState<string | null>(null);

  const partnerPicker = usePartnerPicker(PARTNER_TYPES, partnerId || undefined);

  useEffect(() => {
    setHeader({ title: t("form.newTitle"), backTo: "/rentals" });
  }, [setHeader, t]);

  useEffect(() => {
    const booking = source.data;
    if (!fromId || !booking || prefilledFrom === fromId) return;
    setPrefilledFrom(fromId);
    setWho(whoOf(booking));
    setPartnerId(booking.borrower_partner_id ?? "");
    setMemberId(booking.borrower_user_id ?? "");
    setNote(booking.note ?? "");
    const window = bookAgainWindow(booking, timezone);
    setStartDate(window.startDate);
    setStartTime(window.startTime);
    setEndDate(window.endDate);
    setEndTime(window.endTime);
    const prefilled = linesOf(booking);
    if (prefilled.length) setLines(prefilled);
  }, [fromId, prefilledFrom, source.data, timezone]);

  // A request fills the form once too.
  useEffect(() => {
    const request = waiting;
    if (!request || prefilledFrom === request.id) return;
    setPrefilledFrom(request.id);
    setPartnerId(request.client_id ?? "");
    setStartDate(request.start_date);
    setEndDate(request.end_date);
    // The page asks for days: things come back at the hour they left.
    setStartTime("09:00");
    setEndTime(request.end_date > request.start_date ? "09:00" : "16:00");
    const delivery = request.delivery
      ? t("requests.delivery", { address: request.delivery_address ?? "" })
      : "";
    setNote([delivery, request.note].filter(Boolean).join(". "));
    const prefilled = linesAsked(request, () => nextKey++);
    if (prefilled.length) setLines(prefilled);
  }, [waiting, prefilledFrom, t]);

  const startsAt = wallTimeToIso(startDate, startTime, timezone);
  const endsAt = wallTimeToIso(endDate, endTime, timezone);
  // Only lines with something chosen are sent, so the check answers by position in this
  // list, not on the sheet.
  const chosen = useMemo(
    () =>
      lines.flatMap((line): { key: number; payload: BookingLineIn }[] => {
        const payload = payloadOf(line);
        return payload ? [{ key: line.key, payload }] : [];
      }),
    [lines],
  );
  const payloadLines = useMemo(
    () => chosen.map((entry) => entry.payload),
    [chosen],
  );
  const payloadKey = JSON.stringify(payloadLines);
  const borrowerReady = Boolean(who === "partner" ? partnerId : memberId);
  const windowReady = new Date(endsAt) > new Date(startsAt);

  // React Query keeps `mutate` stable, so the debounced check can depend on it without
  // re-firing on every render.
  const checkAvailability = check.mutate;
  useEffect(() => {
    if (!borrowerReady || !windowReady || payloadLines.length === 0) return;
    const timer = window.setTimeout(() => {
      checkAvailability({
        starts_at: startsAt,
        ends_at: endsAt,
        lines: payloadLines,
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [
    startsAt,
    endsAt,
    payloadKey,
    borrowerReady,
    windowReady,
    checkAvailability,
    payloadLines,
  ]);

  const partnerList = {
    isError: partnerPicker.error != null,
    error: partnerPicker.error,
    refetch: partnerPicker.retry,
  };
  const optionsFailed =
    models.isError ||
    assets.isError ||
    kits.isError ||
    partnerList.isError ||
    members.isError;
  const borrowerListFailed = {
    partner: partnerList.isError,
    member: members.isError,
  }[who];
  // Empty only once all three lists have answered; before that it may be a slow
  // request.
  const noEquipment = fleetIsEmpty(models, assets, kits);
  const checkFailed = check.isError;
  const checkForbidden = isForbiddenError(check.error);
  const checks = check.data?.lines ?? [];
  const failingLine = checks.find((line) => !line.ok);
  const price = useBookingPrices(
    check.data,
    borrowerReady && windowReady && payloadLines.length > 0,
  );
  const canSave =
    borrowerReady &&
    windowReady &&
    payloadLines.length > 0 &&
    !check.isPending &&
    Boolean(check.data?.ok) &&
    price.ready;
  const linePrices = linePricesOf(lines, chosen, price.prices);
  const footerHint = footerMessage(t, {
    noEquipment,
    borrowerReady,
    borrowerListFailed,
    windowReady,
    lineChosen: payloadLines.length > 0,
    failingLine,
    checkFailed,
    forbidden: checkForbidden,
    checking: check.isPending,
    priceReady: price.ready,
  });

  const discard = useBookingDiscard({
    // A line with nothing chosen on it is not work, so it does not count.
    filled: JSON.stringify([
      partnerId,
      memberId,
      note,
      startDate,
      startTime,
      endDate,
      endTime,
      payloadLines,
      price.manual,
    ]),
    clientDraft,
    saved: create.isSuccess,
    prefilled: prefilledFrom,
    close,
  });

  function updateLine(key: number, patch: Partial<LineDraft>) {
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );
  }

  function moveWindow(start: string, end: string) {
    const nextStart = isoToWall(start, timezone);
    const nextEnd = isoToWall(end, timezone);
    setStartDate(nextStart.date);
    setStartTime(nextStart.time);
    setEndDate(nextEnd.date);
    setEndTime(nextEnd.time);
  }

  function save() {
    if (!canSave) return;
    create.mutate(
      {
        starts_at: startsAt,
        ends_at: endsAt,
        note: note.trim() || undefined,
        borrower_partner_id: who === "partner" ? partnerId : undefined,
        borrower_user_id: who === "member" ? memberId : undefined,
        lines: payloadLines,
        ...price.fields,
        request_id:
          prefilledFrom && prefilledFrom === requestId ? requestId : undefined,
      },
      {
        onSuccess: (booking) => {
          if (prefilledFrom && prefilledFrom === requestId) {
            fromRequest.accept(booking.id);
          } else {
            navigate("/rentals");
          }
        },
      },
    );
  }

  // An account that cannot book is told before it fills anything in.
  if (!canWrite) {
    return (
      <ReadOnlyNotice
        module="rentals"
        instead={{ to: "/rentals/bookings", label: t("tabs.bookings") }}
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

  return (
    <Sheet
      open
      onClose={discard.requestClose}
      maxWidth="2xl"
      aria-label={t("form.newTitle")}
    >
      <SheetHeader title={t("form.newTitle")} onClose={discard.requestClose} />
      <SheetBody className="p-5">
        <div className="flex flex-col gap-4 md:gap-6">
          {optionsFailed ? (
            <ChoicesFailed
              choices={[models, assets, kits, members, partnerList]}
            />
          ) : null}
          <BookAgainHint booking={source.data} />
          <RequestHint request={fromRequest.request} />
          <BorrowerSection
            who={who}
            onWho={setWho}
            partnerId={partnerId}
            onPartnerId={setPartnerId}
            memberId={memberId}
            onMemberId={setMemberId}
            onClientDraft={setClientDraft}
            partners={partnerPicker.options}
            partnersLoading={partnerPicker.loading}
            partnersFailure={partnerPicker.failure}
            onPartnerSearch={partnerPicker.setSearch}
            members={members.data ?? []}
            suggested={suggestedBy(waiting)}
          />
          <WindowSection
            startDate={startDate}
            onStartDate={setStartDate}
            startTime={startTime}
            onStartTime={setStartTime}
            endDate={endDate}
            onEndDate={setEndDate}
            endTime={endTime}
            onEndTime={setEndTime}
            windowReady={windowReady}
          />
          <LinesSection
            lines={lines}
            models={models.data ?? []}
            assets={assets.data ?? []}
            kits={kits.data ?? []}
            checks={lines.map(
              (line) =>
                checks[chosen.findIndex((entry) => entry.key === line.key)],
            )}
            prices={linePrices}
            noEquipment={noEquipment}
            onUpdate={updateLine}
            onMoveWindow={moveWindow}
            onAdd={() =>
              setLines((current) => [
                ...current,
                {
                  key: nextKey++,
                  kind: models.data?.length ? "model" : "asset",
                  model: "",
                  itemId: "",
                  kitId: "",
                  quantity: 1,
                },
              ])
            }
            onRemove={(key) =>
              setLines((current) => current.filter((line) => line.key !== key))
            }
          />
          <PriceSection
            prices={price.prices}
            manual={price.manual}
            onManual={price.setManual}
          />
          <Input
            label={t("form.note")}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={t("form.notePlaceholder")}
          />
        </div>
      </SheetBody>
      <SheetFooter>
        <p
          role="status"
          className="m-0 mb-2 text-xs text-on-secondary empty:hidden"
        >
          {footerHint}
        </p>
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
            disabled={!canSave}
            isLoading={create.isPending}
            onClick={save}
          >
            {t("form.save")}
          </Button>
        </SheetActions>
      </SheetFooter>
      <DiscardDraftDialog {...discard.dialogProps} />
    </Sheet>
  );
}
