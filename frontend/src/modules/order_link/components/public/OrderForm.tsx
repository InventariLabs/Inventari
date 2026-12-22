import { type Ref, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Clock } from "lucide-react";

import {
  Button,
  Card,
  extractApiErrorCode,
  Input,
  NativeSelect,
  Textarea,
  useDebounce,
} from "@/module-public-sdk";

import type { PageContent, SentOrder } from "../../api/publicOrder";
import {
  useBasket,
  useRefusalText,
  useSendOrder,
} from "../../hooks/usePublicOrder";
import {
  formatDay,
  formatMoney,
  oneFullStop,
  weekdayName,
} from "../../lib/format";
import {
  addsTax,
  deliveryDates,
  quantityProblem,
  sendingKey,
  wantedLines,
} from "../../lib/wanted";
import { Offer } from "./Offer";

const PRICING_DELAY_MS = 600;

/** The offer, the wanted day and the notes, the server's total, and "send". */
export function OrderForm({
  token,
  content,
  onSent,
  headingRef,
}: {
  token: string;
  content: PageContent;
  onSent: (order: SentOrder) => void;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const { t, i18n } = useTranslation("order_link");
  const [typed, setTyped] = useState<Record<string, string>>({});
  // The customer picks the day: a filled-in one is sent without being read.
  const [day, setDay] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  // One key per order: a second press, or a retry, writes nothing twice.
  const key = useRef(sendingKey());
  const send = useSendOrder(token);
  const refusal = useRefusalText();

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
  // The cutoff passed since the day was chosen.
  const passed = day !== "" && day < content.earliest_day;
  const taxed = addsTax(content.products);
  const dayRefused =
    extractApiErrorCode(send.error) === "ORDER_LINK_DAY_PASSED";

  // A refusal answers the order's contents as they were sent; changing them
  // asks again. A refused day keeps its warning until the day changes.
  const clearOrderRefusal = () => {
    if (send.error && !dayRefused) send.reset();
  };

  const submit = () => {
    send.mutate(
      {
        key: key.current,
        wanted_date: day,
        customer_reference: reference.trim() || null,
        note: note.trim() || null,
        lines,
      },
      {
        onSuccess: (order) => {
          key.current = sendingKey();
          setTyped({});
          setReference("");
          setNote("");
          onSent(order);
        },
        onError: (error) => {
          // This key already names an order with other contents: the key is
          // spent, so the next try is a new order under a new key.
          if (extractApiErrorCode(error) === "ORDER_LINK_ORDER_CHANGED") {
            key.current = sendingKey();
          }
        },
      },
    );
  };

  return (
    <form
      className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {passed || dayRefused ? (
        <div
          role="alert"
          className="flex gap-3 rounded-lg border border-border bg-amber-100 p-4 text-sm text-on lg:col-span-2"
        >
          <Clock size={20} aria-hidden className="shrink-0 text-on-warning" />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="m-0 font-semibold">{t("public.dayPassedTitle")}</p>
            <p className="m-0">
              {oneFullStop(
                t("public.dayPassedBody", {
                  day: formatDay(content.earliest_day, i18n.language),
                }),
              )}
            </p>
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-col gap-4">
        {content.delivery_address ? (
          <Card className="flex flex-col gap-1 p-4 lg:hidden">
            <h2 className="m-0 text-base font-semibold">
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

      <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4">
        <Card className="flex flex-col gap-3 p-4">
          <h2 className="m-0 text-base font-semibold">
            {t("public.termsTitle")}
          </h2>
          <NativeSelect
            label={t("public.wantedDay")}
            required
            value={day}
            onChange={(event) => {
              setDay(event.target.value);
              send.reset();
            }}
            description={oneFullStop(
              [
                t("public.earliest", {
                  day: formatDay(content.earliest_day, i18n.language),
                }),
                content.cutoff_hour === null
                  ? ""
                  : t("public.cutoff", { hour: content.cutoff_hour }),
                content.delivery_days.length === 7
                  ? ""
                  : t("public.deliveryDays", {
                      days: content.delivery_days
                        .map((weekday) => weekdayName(weekday, i18n.language))
                        .join(", "),
                    }),
              ]
                .filter(Boolean)
                .join(" "),
            )}
          >
            <option value="">{t("public.chooseDay")}</option>
            {passed ? (
              <option value={day}>{formatDay(day, i18n.language)}</option>
            ) : null}
            {days.map((date) => (
              <option key={date} value={date}>
                {formatDay(date, i18n.language)}
              </option>
            ))}
          </NativeSelect>
          {passed ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDay(content.earliest_day);
                send.reset();
              }}
            >
              {t("public.useDay", {
                day: formatDay(content.earliest_day, i18n.language),
              })}
            </Button>
          ) : null}
          {content.is_consumer ? null : (
            <Input
              label={t("public.reference")}
              placeholder={t("public.optional")}
              maxLength={100}
              value={reference}
              onChange={(event) => {
                setReference(event.target.value);
                clearOrderRefusal();
              }}
            />
          )}
          <Textarea
            label={t("public.notes")}
            placeholder={t("public.optional")}
            maxLength={1000}
            rows={2}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
              clearOrderRefusal();
            }}
          />
        </Card>
        <Card className="flex flex-col gap-3 p-4">
          {lines.length === 0 ? null : (
            <div aria-live="polite" className="flex flex-col gap-2 text-sm">
              <h2 className="m-0 text-base font-semibold">
                {t("public.items", { count: lines.length })}
              </h2>
              {priced ? (
                <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 tabular-nums">
                  {taxed ? (
                    <>
                      <dt>{t("public.net")}</dt>
                      <dd className="m-0 text-right">
                        {formatMoney(
                          priced.total_net,
                          priced.currency,
                          i18n.language,
                        )}
                      </dd>
                      <dt>{t("public.vat")}</dt>
                      <dd className="m-0 text-right">
                        {formatMoney(
                          priced.total_tax,
                          priced.currency,
                          i18n.language,
                        )}
                      </dd>
                    </>
                  ) : null}
                  <dt className="font-semibold">{t("public.total")}</dt>
                  <dd className="m-0 text-right text-base font-semibold">
                    {formatMoney(
                      priced.total_gross,
                      priced.currency,
                      i18n.language,
                    )}
                  </dd>
                </dl>
              ) : basket.error && settled === wanted ? (
                <p role="alert" className="m-0 text-on-danger">
                  {refusal(basket.error)}
                </p>
              ) : (
                <p className="m-0 text-on-muted">{t("public.pricing")}</p>
              )}
            </div>
          )}
          <p className="m-0 text-xs text-on-muted">
            {content.can_email
              ? t("public.deliveryNote")
              : t("public.deliveryNoteNoEmail")}
          </p>
          {send.error && !dayRefused ? (
            <p role="alert" className="m-0 text-sm text-on-danger">
              {refusal(send.error)}
            </p>
          ) : null}
          <Button
            type="submit"
            isLoading={send.isPending}
            disabled={!lines.length || invalid || passed}
          >
            {t("public.send")}
          </Button>
        </Card>
      </div>
    </form>
  );
}
