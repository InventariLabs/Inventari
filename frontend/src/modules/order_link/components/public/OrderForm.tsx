import { type MutableRefObject, type Ref, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Card,
  cn,
  extractApiErrorCode,
  useDebounce,
} from "@/module-public-sdk";

import type { PageContent, PageOrder, SentOrder } from "../../api/publicOrder";
import { useBasket, useSendOrder } from "../../hooks/usePublicOrder";
import {
  addsTax,
  afterSend,
  deliveryDates,
  draftOf,
  quantityProblem,
  sendingKey,
  wantedLines,
} from "../../lib/wanted";
import { ChangingNotice, DayNotice } from "./FormNotices";
import { Offer } from "./Offer";
import { OrderSummary } from "./OrderSummary";
import { Terms } from "./Terms";

const PRICING_DELAY_MS = 600;

/** What the form holds, with the key it would be sent under. */
export type Draft = ReturnType<typeof draftOf> & { key: string };

/** The new order not sent yet, and the form showing it, if one is. */
export interface Unsent {
  draft: Draft | null;
  /** Applies what an arrived send left of the draft to the form showing it. */
  adopt: ((left: Draft | null) => void) | null;
}

/**
 * The offer, the wanted day and the notes, the server's total, and "send".
 * With `replaces`, it opens filled from that order and sends its replacement.
 */
export function OrderForm({
  token,
  content,
  onSent,
  headingRef,
  replaces,
  changingRef,
  onKeep,
  onSeparate,
  unsent,
}: {
  token: string;
  content: PageContent;
  onSent: (order: SentOrder) => void;
  headingRef?: Ref<HTMLHeadingElement>;
  /** The order being changed, as it was when the change began. */
  replaces: PageOrder | null;
  changingRef?: Ref<HTMLHeadingElement>;
  /** Drop the change and what was filled in for it. */
  onKeep: () => void;
  /** Keep what is filled in, as an order of its own. */
  onSeparate: () => void;
  /** The new order not sent yet; a change borrows the form and leaves it. */
  unsent: MutableRefObject<Unsent>;
}) {
  const { t } = useTranslation("order_link");
  const [draft] = useState(
    () =>
      (!replaces && unsent.current.draft) || {
        ...draftOf(replaces, content),
        key: sendingKey(),
      },
  );
  const [typed, setTyped] = useState(draft.typed);
  const [day, setDay] = useState(draft.day);
  const [reference, setReference] = useState(draft.reference);
  const [note, setNote] = useState(draft.note);
  // One key per order: a second press, or a retry, writes nothing twice.
  const [orderKey, setOrderKey] = useState(draft.key);
  const send = useSendOrder(token, (order) => {
    // An order sent for a change leaves the new order alone.
    const held = order.replaces ? null : unsent.current.draft;
    if (!held) return;
    const left = afterSend(held, order, content.products);
    if (left === held) return;
    unsent.current.draft = left;
    unsent.current.adopt?.(left);
  });

  useEffect(() => {
    if (replaces) return;
    const store = unsent.current;
    const adopt = (left: Draft | null) => {
      setOrderKey(left?.key ?? sendingKey());
      if (left) return;
      setTyped({});
      setDay("");
      setReference("");
      setNote("");
    };
    store.adopt = adopt;
    return () => {
      if (store.adopt === adopt) store.adopt = null;
    };
  }, [unsent, replaces]);

  useEffect(() => {
    if (replaces || send.isSuccess) return;
    unsent.current.draft = {
      typed,
      day,
      reference,
      note,
      leftOut: [],
      key: orderKey,
    };
  }, [unsent, replaces, send.isSuccess, typed, day, reference, note, orderKey]);

  const offered = content.products.length > 0;
  const lines = wantedLines(content.products, typed);
  const wanted = JSON.stringify(lines);
  const settled = useDebounce(wanted, PRICING_DELAY_MS);
  const basket = useBasket(token, settled);
  const priced =
    settled === wanted && !basket.isPlaceholderData ? basket.data : undefined;

  const invalid = content.products.some((product) =>
    quantityProblem(typed[product.product_id] ?? "", product),
  );
  const days = deliveryDates(
    content.earliest_day,
    content.delivery_days,
    content.latest_day,
  );
  // The cutoff passed, or the day was chosen on an earlier visit or order.
  const passed = day !== "" && !days.includes(day);
  const taxed = addsTax(content.products);
  const dayRefused =
    extractApiErrorCode(send.error) === "ORDER_LINK_DAY_PASSED";

  // The seller may answer the order, or the customer withdraw it, meanwhile.
  const stale =
    replaces !== null &&
    !content.orders.some(
      (order) => order.id === replaces.id && order.state === "waiting",
    );
  const waiting = content.orders.filter(
    (order) => order.state === "waiting" && order.id !== replaces?.id,
  );

  // A refusal answers the order's contents as they were sent; changing them
  // asks again. A refused day keeps its warning until the day changes.
  const clearOrderRefusal = () => {
    if (send.error && !dayRefused) send.reset();
  };

  const submit = () => {
    send.mutate(
      {
        key: orderKey,
        wanted_date: day,
        customer_reference: reference.trim() || null,
        note: note.trim() || null,
        lines,
        ...(replaces ? { replaces: replaces.id } : {}),
      },
      {
        onSuccess: onSent,
        onError: (error) => {
          // This key already names an order with other contents: the key is
          // spent, so the next try is a new order under a new key.
          if (extractApiErrorCode(error) === "ORDER_LINK_ORDER_CHANGED") {
            setOrderKey(sendingKey());
          }
        },
      },
    );
  };

  return (
    <form
      // The narrower side column below `xl` leaves the offer's table room for
      // long product names.
      className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px]"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {replaces ? (
        <ChangingNotice
          headingRef={changingRef}
          number={replaces.number}
          stale={stale}
          leftOut={draft.leftOut}
          onDrop={() => {
            send.reset();
            if (stale) onSeparate();
            else onKeep();
          }}
        />
      ) : null}
      {offered && (passed || dayRefused) ? (
        <DayNotice
          day={day}
          earliest={content.earliest_day}
          // Nothing was sent yet: only the changed order's own day is gone.
          unsent={replaces !== null && !dayRefused}
        />
      ) : null}

      <div
        className={cn(
          "flex min-w-0 flex-col gap-4",
          !offered && "lg:col-span-2",
        )}
      >
        {offered && content.delivery_address ? (
          <Card className="flex flex-col gap-1 p-4 lg:hidden">
            <h2 className="m-0 text-sm md:text-base font-semibold">
              {t("public.delivery")}
            </h2>
            <p className="m-0 whitespace-pre-line text-sm text-on">
              {content.delivery_address}
            </p>
            <p className="m-0 text-xs text-on-muted">
              {t("public.deliveryHint")}
            </p>
          </Card>
        ) : null}
        <Offer
          content={content}
          typed={typed}
          priced={priced?.lines}
          headingRef={headingRef}
          onType={(productId, text) => {
            setTyped((current) => ({ ...current, [productId]: text }));
            clearOrderRefusal();
          }}
          onAsLastTime={(quantities, lastNote) => {
            setTyped(quantities);
            setNote(lastNote);
            clearOrderRefusal();
          }}
        />
      </div>

      {offered ? (
        <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4">
          <Terms
            content={content}
            days={days}
            day={day}
            passed={passed}
            onDay={(next) => {
              setDay(next);
              send.reset();
            }}
            reference={reference}
            onReference={(text) => {
              setReference(text);
              clearOrderRefusal();
            }}
            note={note}
            onNote={(text) => {
              setNote(text);
              clearOrderRefusal();
            }}
          />
          <OrderSummary
            count={lines.length}
            priced={priced}
            taxed={taxed}
            priceError={settled === wanted ? basket.error : null}
            canEmail={content.can_email}
            waiting={waiting}
            sendError={dayRefused || stale ? null : send.error}
            sending={send.isPending}
            blocked={invalid || passed || stale}
            changing={replaces !== null && !stale}
          />
        </div>
      ) : null}
    </form>
  );
}
