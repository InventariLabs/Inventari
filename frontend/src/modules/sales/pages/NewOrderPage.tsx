import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import {
  Button,
  Card,
  ReadOnlyNotice,
  decimalForInput,
  typedDecimal,
  useCanWrite,
  useFormGuard,
  useIsHomeProfile,
  useModulePageHeader,
  useModules,
} from "@/module-sdk";
import { CustomerPicker } from "@/modules/partners/moduleApi";

import {
  salesApi,
  type OrderCreate,
  type LineInput,
  type OrderDraft,
} from "../api/sales";
import { MessageEntry } from "../components/MessageEntry";
import {
  BusinessOrderFields,
  HomeOrderFields,
} from "../components/NewOrderFields";
import { OrderLinesEditor } from "../components/OrderLinesEditor";
import { PartnersOffNotice } from "../components/PartnersOffNotice";
import { useOrderRefusal } from "../hooks/useOrderRefusal";
import { useCreateOrder, useRate, useTerms } from "../hooks/useSales";
import {
  draftsFrom,
  draftsFromMessage,
  emptyLine,
  lineNumberError,
  needsFixing,
  needsRunDay,
  payloadOf,
  type LineDraft,
} from "../lib/lines";
import { isPickup } from "../lib/fulfillments";
import { EMPTY_FORM, type OrderForm } from "../lib/orderForm";
import { termsDaysOf } from "../lib/terms";

function readyToSave(input: {
  partnerId: string;
  lineCount: number;
  unfinished: boolean;
  runDayMissing: boolean;
  termsValid: boolean;
  numberError: string | undefined;
}): boolean {
  return (
    Boolean(input.partnerId) &&
    input.lineCount > 0 &&
    !input.unfinished &&
    !input.runDayMissing &&
    input.termsValid &&
    !input.numberError
  );
}

/** Anything typed on a line counts as work; the sheet's first empty line does not. */
function lineTouched(line: LineDraft): boolean {
  return (
    line.written !== undefined ||
    line.product !== null ||
    line.name.trim() !== "" ||
    line.unitPrice.trim() !== "" ||
    line.discount.trim() !== "" ||
    line.quantity !== "1"
  );
}

function draftIsDirty(form: OrderForm, lines: LineDraft[]): boolean {
  const changed = (Object.keys(EMPTY_FORM) as (keyof OrderForm)[]).some(
    (field) => form[field] !== EMPTY_FORM[field],
  );
  return changed || lines.length > 1 || lines.some(lineTouched);
}

/** The one thing that still keeps the order from being saved. */
function SaveHint({
  partnerId,
  unfinished,
  runDayMissing,
  termsInvalid,
  numberError,
  home,
}: {
  partnerId: string;
  unfinished: boolean;
  runDayMissing: boolean;
  termsInvalid: boolean;
  numberError: string | undefined;
  home: boolean;
}) {
  const { t } = useTranslation("sales");
  if (!partnerId)
    return (
      <p className="m-0 mr-auto text-sm text-on-muted">
        {t("new.needCustomer")}
      </p>
    );
  if (numberError)
    return <p className="m-0 mr-auto text-sm text-on-muted">{numberError}</p>;
  if (unfinished)
    return (
      <p className="m-0 mr-auto text-sm text-on-muted">{t("new.fixLines")}</p>
    );
  if (runDayMissing)
    return (
      <p className="m-0 mr-auto text-sm text-on-muted">
        {home ? t("new.home.needRunDay") : t("new.needRunDay")}
      </p>
    );
  if (termsInvalid)
    return (
      <p className="m-0 mr-auto text-sm text-on-muted">{t("new.termsRange")}</p>
    );
  return (
    <p className="m-0 mr-auto text-sm text-on-muted">{t("new.needLine")}</p>
  );
}

/** What the sheet says, with everything left empty kept out of the request. */
function orderBody(
  asOffer: boolean,
  lines: OrderCreate["lines"],
  typed: Omit<OrderForm, "address"> & {
    partnerId: string;
    /** `null` saves the order without one; `undefined` takes the customer's. */
    address: string | null | undefined;
    fromMessage: boolean;
  },
): OrderCreate {
  const currency = typed.currency.trim().toUpperCase();
  const days = termsDaysOf(typed.termsDays);
  return {
    partner_id: typed.partnerId,
    as_offer: asOffer,
    urgent: typed.urgent,
    fulfillment: typed.fulfillment,
    from_message: typed.fromMessage || undefined,
    lines,
    promised_date: typed.promised || undefined,
    customer_reference: typed.reference.trim() || undefined,
    delivery_address: typed.address,
    payment_terms_days: days.value ?? undefined,
    note: typed.note.trim() || undefined,
    valid_until: asOffer && typed.validUntil ? typed.validUntil : undefined,
    currency: currency || undefined,
    exchange_rate: (currency && typedDecimal(typed.rate)) || undefined,
  };
}

export default function NewOrderPage() {
  const { t } = useTranslation("sales");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("sales");
  const { isModuleEnabled } = useModules();
  const partnersEnabled = isModuleEnabled("partners");
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const create = useCreateOrder();

  const [partnerId, setPartnerId] = useState(params.get("partner_id") ?? "");
  const [form, setForm] = useState(EMPTY_FORM);
  const patchForm = (patch: Partial<OrderForm>) =>
    setForm((current) => ({ ...current, ...patch }));
  const [lines, setLines] = useState<LineDraft[]>(() => [emptyLine()]);
  const [discounts, setDiscounts] = useState(false);
  const initialPartner = useRef(params.get("partner_id") ?? "");
  const { handleRefusal, refusalSheet } = useOrderRefusal(partnerId);

  const home = useIsHomeProfile();
  const terms = useTerms(partnerId || undefined);
  const lastRate = useRate(form.currency.trim().toUpperCase());

  useEffect(() => {
    setHeader({ title: t("new.title"), backTo: "/sales/orders" });
  }, [setHeader, t]);

  // The rate last used for this currency is the one the person starts from.
  const suggestedRate = decimalForInput(lastRate.data?.exchange_rate, 8);
  const shownRate = form.rate || suggestedRate;
  const orderCurrency =
    form.currency.trim().length === 3
      ? form.currency.trim().toUpperCase()
      : undefined;

  const payloads = useMemo(
    () =>
      lines
        .map((line) => payloadOf(line, orderCurrency))
        .filter((line) => line !== null),
    [lines, orderCurrency],
  );
  const runDayMissing = needsRunDay(lines);
  const unfinished = lines.some(needsFixing);
  const paymentDays = termsDaysOf(form.termsDays);
  const numberError = lines
    .map((line) => lineNumberError(line, orderCurrency))
    .find(Boolean);
  const ready = readyToSave({
    partnerId,
    lineCount: payloads.length,
    unfinished,
    runDayMissing,
    termsValid: paymentDays.valid,
    numberError,
  });

  // The first empty line is the starting point, not work; a chosen customer or anything
  // typed is.
  const dirty =
    partnerId !== initialPartner.current || draftIsDirty(form, lines);
  useFormGuard(dirty && !create.isSuccess, t("guardName"));

  const submit = (asOffer: boolean) => {
    if (!ready) return;
    // A home's form shows no address for a collected order, so none is saved with it.
    const address =
      home && isPickup(form.fulfillment)
        ? null
        : form.address.trim() || undefined;
    const body = orderBody(asOffer, payloads, {
      ...form,
      partnerId,
      address,
      rate: shownRate,
      fromMessage: lines.some((line) => line.written !== undefined),
    });
    const send = () => {
      create.mutate(body, {
        onSuccess: (order) => navigate(`/sales/orders/${order.id}`),
        onError: (error) =>
          handleRefusal(error, () =>
            create.mutate(body, {
              onSuccess: (order) => navigate(`/sales/orders/${order.id}`),
            }),
          ),
      });
    };
    send();
  };

  // A draft fills only what is empty and adds its lines after the typed ones.
  const applyDraft = (draft: OrderDraft) => {
    if (draft.partner_id && partnersEnabled)
      setPartnerId((current) => current || (draft.partner_id as string));
    setForm((current) => ({
      ...current,
      promised: current.promised || (draft.promised_date ?? ""),
      reference: current.reference || (draft.customer_reference ?? ""),
      note: [current.note, draft.note].filter(Boolean).join("\n"),
    }));
    setLines((current) => [
      ...current.filter(lineTouched),
      ...draftsFromMessage(draft.lines),
    ]);
  };

  const takeLastTime = useCallback((last: { lines: LineInput[] }) => {
    if (last.lines.length === 0) return;
    const drafts = draftsFrom(last.lines);
    setLines(drafts);
    if (drafts.some((line) => line.discount)) setDiscounts(true);
  }, []);

  const showDiscounts = (shown: boolean) => {
    setDiscounts(shown);
    // A discount nobody sees must not lower the price.
    if (!shown)
      setLines((current) => current.map((line) => ({ ...line, discount: "" })));
  };

  // A link from the partner's page ("as last time") arrives with the lines already in.
  const wantsLastTime = params.get("as_last_time") === "1";
  const lastTimeFor = useRef("");
  useEffect(() => {
    if (!wantsLastTime || !partnerId || lastTimeFor.current === partnerId)
      return;
    lastTimeFor.current = partnerId;
    void salesApi.asLastTime(partnerId).then(takeLastTime);
  }, [wantsLastTime, partnerId, takeLastTime]);

  // An account that cannot save an order is told before it types one.
  if (!canWrite) {
    return (
      <div className="flex flex-col gap-3.5 md:gap-5">
        <ReadOnlyNotice
          module="sales"
          instead={{ to: "/sales/orders", label: t("tabs.orders") }}
        />
      </div>
    );
  }

  const fields = {
    form,
    onChange: patchForm,
    terms: terms.data,
    rate: shownRate,
  };

  return (
    <div className="flex flex-col gap-3.5 md:gap-5">
      {lines.some((line) => line.written !== undefined) ? (
        <p role="status" className="m-0 text-sm text-on-secondary">
          {t("new.fromMessage")}
        </p>
      ) : null}
      {/* Disabled while the save is in flight, so the sheet shows what is being
          written. */}
      <fieldset
        disabled={create.isPending}
        className="m-0 flex min-w-0 flex-col gap-3.5 md:gap-5 border-0 p-0"
      >
        <Card className="flex flex-col gap-4 p-4">
          <MessageEntry partnerId={partnerId} onDraft={applyDraft} />
          {partnersEnabled ? (
            <CustomerPicker
              id="sales-new-customer"
              label={t("new.customerLabel")}
              value={partnerId}
              onChange={setPartnerId}
              placeholder={t("new.chooseCustomer")}
              searchPlaceholder={t("new.searchCustomer")}
            />
          ) : (
            <PartnersOffNotice label={t("new.customerLabel")} />
          )}
          {home ? null : <BusinessOrderFields {...fields} />}
        </Card>

        <Card className="flex flex-col gap-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="m-0 text-sm md:text-base font-semibold">
              {home ? t("new.home.lines") : t("new.lines")}
            </h2>
            <Button
              variant="outline"
              disabled={!partnerId}
              onClick={() =>
                void salesApi.asLastTime(partnerId).then(takeLastTime)
              }
            >
              {t("new.asLastTime")}
            </Button>
          </div>
          <OrderLinesEditor
            lines={lines}
            partnerId={partnerId}
            currency={orderCurrency}
            onChange={setLines}
            supply={{ dispatchLocationId: null, wantedOn: form.promised }}
            discounts={!home || discounts}
          />
        </Card>
        {home ? (
          <Card className="flex flex-col gap-4 p-4">
            <HomeOrderFields
              {...fields}
              termsFailed={terms.isError}
              discounts={discounts}
              onDiscounts={showDiscounts}
            />
          </Card>
        ) : null}
      </fieldset>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {!ready ? (
          <SaveHint
            partnerId={partnerId}
            unfinished={unfinished}
            runDayMissing={runDayMissing}
            termsInvalid={!paymentDays.valid}
            numberError={numberError}
            home={home}
          />
        ) : null}
        <Button
          saves
          variant="outline"
          disabled={!ready || create.isPending}
          onClick={() => submit(true)}
        >
          {t("new.saveOffer")}
        </Button>
        <Button
          saves
          variant="primary"
          disabled={!ready || create.isPending}
          onClick={() => submit(false)}
        >
          {t("new.saveAndConfirm")}
        </Button>
      </div>
      {refusalSheet}
    </div>
  );
}
