import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useFormGuard, useOrganizationTimezone } from "@/module-sdk";

import type { RequestDetail } from "../api/customerPage";
import type { Booking } from "../api/rentals";
import type { Who } from "../components/BorrowerSection";
import { wallTimeToIso } from "../lib/datetime";
import {
  bookAgainPeriod,
  defaultPeriod,
  periodOf,
  requestedPeriod,
  type Period,
} from "../lib/period";
import {
  lineFor,
  lineId,
  linesAsked,
  linesOf,
  type LineDraft,
  type Thing,
} from "../lib/shelf";

/**
 * The borrower kind of a booking, in the form's own vocabulary. A booking that
 * holds only a name asks for a client again.
 */
function whoOf(booking: Booking): Who {
  return booking.borrower_kind === "user" ? "member" : "partner";
}

/**
 * Asks before a typed booking is left. What the form opened with, or was filled
 * with from another booking or a request, is not typed.
 */
function useTypedGuard(
  filled: string,
  /** The booking or request that filled the form; the values arrive with it. */
  prefilled: string | null,
  /** The box for a new client holds something not added yet. */
  clientDraft: boolean,
  saved: boolean,
) {
  const { t } = useTranslation("rentals");
  const [start, setStart] = useState({ filled, prefilled });
  if (start.prefilled !== prefilled) setStart({ filled, prefilled });
  const dirty = start.prefilled === prefilled && start.filled !== filled;
  useFormGuard((dirty || clientDraft) && !saved, t("form.newTitle"));
}

/**
 * What a new booking is filled with: who takes it, the window, the things and a
 * note. `source` is the booking "Book again" repeats, `asked` the customer's waiting
 * request the booking answers.
 */
export function useBookingDraft(
  fromId: string | undefined,
  source: Booking | undefined,
  asked: RequestDetail | undefined,
) {
  const { t } = useTranslation("rentals");
  const timezone = useOrganizationTimezone();
  const [who, setWho] = useState<Who>("partner");
  const [partnerId, setPartnerId] = useState("");
  const [memberId, setMemberId] = useState("");
  const [note, setNote] = useState("");
  const [clientDraft, setClientDraft] = useState(false);
  const [period, setPeriod] = useState<Period>(defaultPeriod);
  const [lines, setLines] = useState<LineDraft[]>([]);
  // The source booking or the request fills the form once, when it arrives: a refetch
  // must not overwrite what was typed.
  const [prefilledFrom, setPrefilledFrom] = useState<string | null>(null);

  useEffect(() => {
    if (!fromId || !source || prefilledFrom === fromId) return;
    setPrefilledFrom(fromId);
    setWho(whoOf(source));
    setPartnerId(source.borrower_partner_id ?? "");
    setMemberId(source.borrower_user_id ?? "");
    setNote(source.note ?? "");
    setPeriod(bookAgainPeriod(source, timezone));
    setLines(linesOf(source));
  }, [fromId, prefilledFrom, source, timezone]);

  useEffect(() => {
    if (!asked || prefilledFrom === asked.id) return;
    setPrefilledFrom(asked.id);
    setPartnerId(asked.client_id ?? "");
    const delivery = asked.delivery
      ? t("requests.delivery", { address: asked.delivery_address ?? "" })
      : "";
    setNote([delivery, asked.note].filter(Boolean).join(". "));
    setPeriod(requestedPeriod(asked));
    setLines(linesAsked(asked));
  }, [asked, prefilledFrom, t]);

  const setQuantity = useCallback((thing: Thing, quantity: number) => {
    setLines((current) => {
      const rest = current.filter((line) => lineId(line) !== thing.id);
      if (quantity < 1) return rest;
      if (rest.length === current.length) {
        return [...current, { ...lineFor(thing), quantity }];
      }
      return current.map((line) =>
        lineId(line) === thing.id ? { ...line, quantity } : line,
      );
    });
  }, []);

  return {
    who,
    setWho,
    partnerId,
    setPartnerId,
    memberId,
    setMemberId,
    note,
    setNote,
    setClientDraft,
    period,
    setPeriod,
    startsAt: wallTimeToIso(period.startDate, period.startTime, timezone),
    endsAt: wallTimeToIso(period.endDate, period.endTime, timezone),
    /** The window moved to the one the server suggests. */
    moveTo: (startsAt: string, endsAt: string) =>
      setPeriod(periodOf(startsAt, endsAt, timezone)),
    lines,
    setQuantity,
    updateLine: (key: number, patch: Partial<LineDraft>) =>
      setLines((current) =>
        current.map((line) =>
          line.key === key ? { ...line, ...patch } : line,
        ),
      ),
    removeLine: (key: number) =>
      setLines((current) => current.filter((line) => line.key !== key)),
    prefilledFrom,
    clientDraft,
  };
}

/** The leave guard over everything typed, the price by hand included. */
export function useDraftGuard(
  draft: ReturnType<typeof useBookingDraft>,
  manual: unknown,
  saved: boolean,
) {
  useTypedGuard(
    JSON.stringify([
      draft.partnerId,
      draft.memberId,
      draft.note,
      draft.period,
      draft.lines.map(({ kind, model, itemId, kitId, quantity }) => [
        kind,
        model,
        itemId,
        kitId,
        quantity,
      ]),
      manual,
    ]),
    draft.prefilledFrom,
    draft.clientDraft,
    saved,
  );
}
