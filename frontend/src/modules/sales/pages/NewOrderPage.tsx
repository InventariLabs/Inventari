import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import {
  Button,
  CURRENCY_CODES,
  CUSTOMER_ROLE_TYPES,
  Card,
  DateInput,
  Input,
  NativeSelect,
  ReadOnlyNotice,
  SearchableCombobox,
  Textarea,
  currencyLabel,
  useCanWrite,
  useFormGuard,
  useModulePageHeader,
  useModules,
  useOrganizationCurrency,
  usePartnerPicker,
} from "@/module-sdk";

import { salesApi, type OrderCreate, type OrderDraft } from "../api/sales";
import { MessageEntry } from "../components/MessageEntry";
import { OrderLinesEditor } from "../components/OrderLinesEditor";
import { PartnersOffNotice } from "../components/PartnersOffNotice";
import { SalesTabs } from "../components/SalesTabs";
import { UrgentField } from "../components/Urgent";
import { useOrderRefusal } from "../hooks/useOrderRefusal";
import { useCreateOrder, useRate, useTerms } from "../hooks/useSales";
import {
  draftsFrom,
  draftsFromMessage,
  emptyLine,
  needsFixing,
  needsRunDay,
  payloadOf,
  type LineDraft,
} from "../lib/lines";
import { FULFILLMENTS, type Fulfillment } from "../lib/fulfillments";
import { termsDaysOf } from "../lib/terms";

function readyToSave(input: {
  partnerId: string;
  lineCount: number;
  unfinished: boolean;
  runDayMissing: boolean;
  termsValid: boolean;
}): boolean {
  return (
    Boolean(input.partnerId) &&
    input.lineCount > 0 &&
    !input.unfinished &&
    !input.runDayMissing &&
    input.termsValid
  );
}

function termsMessage(valid: boolean, message: string): string | undefined {
  return valid ? undefined : message;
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

function draftIsDirty(fields: {
  partnerId: string;
  initialPartnerId: string;
  promised: string;
  reference: string;
  address: string;
  termsDays: string;
  note: string;
  validUntil: string;
  currency: string;
  rate: string;
  urgent: boolean;
  fulfillment: string;
  lines: LineDraft[];
}): boolean {
  if (fields.partnerId !== fields.initialPartnerId) return true;
  if (fields.urgent) return true;
  if (fields.fulfillment !== "pickup") return true;
  const typed = [
    fields.promised,
    fields.reference,
    fields.address,
    fields.termsDays,
    fields.note,
    fields.validUntil,
    fields.currency,
    fields.rate,
  ];
  if (typed.some((value) => value !== "")) return true;
  return fields.lines.length > 1 || fields.lines.some(lineTouched);
}

/** The one thing that still keeps the order from being saved. */
function SaveHint({
  partnerId,
  unfinished,
  runDayMissing,
  termsInvalid,
}: {
  partnerId: string;
  unfinished: boolean;
  runDayMissing: boolean;
  termsInvalid: boolean;
}) {
  const { t } = useTranslation("sales");
  if (!partnerId)
    return (
      <p className="m-0 mr-auto text-sm text-on-muted">
        {t("new.needCustomer")}
      </p>
    );
  if (unfinished)
    return (
      <p className="m-0 mr-auto text-sm text-on-muted">{t("new.fixLines")}</p>
    );
  if (runDayMissing)
    return (
      <p className="m-0 mr-auto text-sm text-on-muted">{t("new.needRunDay")}</p>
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
  typed: {
    partnerId: string;
    promised: string;
    reference: string;
    address: string;
    termsDays: string;
    note: string;
    validUntil: string;
    currency: string;
    rate: string;
    urgent: boolean;
    fulfillment: Fulfillment;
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
    delivery_address: typed.address.trim() || undefined,
    payment_terms_days: days.value ?? undefined,
    note: typed.note.trim() || undefined,
    valid_until: asOffer && typed.validUntil ? typed.validUntil : undefined,
    currency: currency || undefined,
    exchange_rate: currency && typed.rate ? typed.rate : undefined,
  };
}

export default function NewOrderPage() {
  const { t, i18n } = useTranslation("sales");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("sales");
  const { isModuleEnabled } = useModules();
  const partnersEnabled = isModuleEnabled("partners");
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const create = useCreateOrder();

  const [partnerId, setPartnerId] = useState(params.get("partner_id") ?? "");
  const [promised, setPromised] = useState("");
  const [reference, setReference] = useState("");
  const [address, setAddress] = useState("");
  const [termsDays, setTermsDays] = useState("");
  const [note, setNote] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [currency, setCurrency] = useState("");
  const [rate, setRate] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [fulfillment, setFulfillment] = useState<Fulfillment>("pickup");
  const [lines, setLines] = useState<LineDraft[]>(() => [emptyLine()]);
  const initialPartner = useRef(params.get("partner_id") ?? "");
  const { handleRefusal, refusalSheet } = useOrderRefusal(partnerId);

  const picker = usePartnerPicker(CUSTOMER_ROLE_TYPES, partnerId || undefined);
  const terms = useTerms(partnerId || undefined);
  const ownCurrency = useOrganizationCurrency();
  const lastRate = useRate(currency.trim().toUpperCase());

  useEffect(() => {
    setHeader({ title: t("new.title"), backTo: "/sales/orders" });
  }, [setHeader, t]);

  // The rate last used for this currency is the one the person starts from.
  const suggestedRate = lastRate.data?.exchange_rate ?? "";
  const shownRate = rate || suggestedRate;
  const orderCurrency =
    currency.trim().length === 3 ? currency.trim().toUpperCase() : undefined;

  const payloads = useMemo(
    () =>
      lines
        .map((line) => payloadOf(line, orderCurrency))
        .filter((line) => line !== null),
    [lines, orderCurrency],
  );
  const runDayMissing = needsRunDay(lines);
  const unfinished = lines.some(needsFixing);
  const paymentDays = termsDaysOf(termsDays);
  const ready = readyToSave({
    partnerId,
    lineCount: payloads.length,
    unfinished,
    runDayMissing,
    termsValid: paymentDays.valid,
  });

  // The first empty line is the sheet's starting point, not work; a customer
  // or anything typed anywhere in the sheet is.
  const dirty = draftIsDirty({
    partnerId,
    initialPartnerId: initialPartner.current,
    promised,
    reference,
    address,
    termsDays,
    note,
    validUntil,
    currency,
    rate,
    urgent,
    fulfillment,
    lines,
  });
  useFormGuard(dirty && !create.isSuccess, t("guardName"));

  const submit = (asOffer: boolean) => {
    if (!ready) return;
    const body = orderBody(asOffer, payloads, {
      partnerId,
      promised,
      reference,
      address,
      termsDays,
      note,
      validUntil,
      currency,
      rate: shownRate,
      urgent,
      fulfillment,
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

  // A draft fills what is still empty and adds its lines after the typed ones:
  // nothing the person entered is replaced.
  const applyDraft = (draft: OrderDraft) => {
    if (draft.partner_id && partnersEnabled)
      setPartnerId((current) => current || (draft.partner_id as string));
    setPromised((current) => current || (draft.promised_date ?? ""));
    setReference((current) => current || (draft.customer_reference ?? ""));
    setNote((current) => [current, draft.note].filter(Boolean).join("\n"));
    setLines((current) => [
      ...current.filter(lineTouched),
      ...draftsFromMessage(draft.lines),
    ]);
  };

  const loadLastTime = async () => {
    const last = await salesApi.asLastTime(partnerId);
    if (last.lines.length > 0) setLines(draftsFrom(last.lines));
  };

  // A link from the partner's page ("as last time") arrives with the lines already in.
  const wantsLastTime = params.get("as_last_time") === "1";
  const lastTimeFor = useRef("");
  useEffect(() => {
    if (!wantsLastTime || !partnerId || lastTimeFor.current === partnerId)
      return;
    lastTimeFor.current = partnerId;
    void salesApi.asLastTime(partnerId).then((last) => {
      if (last.lines.length > 0) setLines(draftsFrom(last.lines));
    });
  }, [wantsLastTime, partnerId]);

  // The page is nothing but the form: an account that cannot save an order is
  // told so before it types one.
  if (!canWrite) {
    return (
      <div className="flex flex-col gap-5">
        <SalesTabs />
        <ReadOnlyNotice
          module="sales"
          instead={{ to: "/sales/orders", label: t("tabs.orders") }}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <SalesTabs />
      {lines.some((line) => line.written !== undefined) ? (
        <p role="status" className="m-0 text-sm text-on-secondary">
          {t("new.fromMessage")}
        </p>
      ) : null}
      {/* One fieldset rather than a `disabled` on every control: while the
          save is in flight the sheet cannot change, so what it shows is what
          the order being written holds. */}
      <fieldset
        disabled={create.isPending}
        className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0"
      >
        <Card className="flex flex-col gap-4 p-4">
          <MessageEntry partnerId={partnerId} onDraft={applyDraft} />
          {partnersEnabled ? (
            <SearchableCombobox
              id="sales-new-customer"
              label={t("new.customerLabel")}
              options={picker.options}
              onSearchChange={picker.setSearch}
              loading={picker.loading}
              failure={picker.failure}
              value={partnerId}
              onChange={setPartnerId}
              placeholder={t("new.chooseCustomer")}
              searchPlaceholder={t("new.searchCustomer")}
              emptyMessage={t("new.noCustomer")}
              title={t("new.customerLabel")}
            />
          ) : (
            <PartnersOffNotice label={t("new.customerLabel")} />
          )}
          <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DateInput
              label={t("new.promised")}
              value={promised}
              onChange={setPromised}
            />
            <Input
              label={t("new.reference")}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
            <Input
              label={t("new.terms")}
              inputMode="numeric"
              value={termsDays}
              error={termsMessage(paymentDays.valid, t("new.termsRange"))}
              placeholder={
                terms.data?.payment_terms_days != null
                  ? String(terms.data.payment_terms_days)
                  : undefined
              }
              onChange={(event) => setTermsDays(event.target.value)}
            />
            <DateInput
              label={t("new.validUntil")}
              value={validUntil}
              onChange={setValidUntil}
            />
            <NativeSelect
              label={t("new.fulfillment")}
              value={fulfillment}
              onChange={(event) =>
                setFulfillment(event.target.value as Fulfillment)
              }
            >
              {FULFILLMENTS.map((value) => (
                <option key={value} value={value}>
                  {value === "pickup"
                    ? t("new.fulfillments.pickup")
                    : t("new.fulfillments.delivery")}
                </option>
              ))}
            </NativeSelect>
          </div>
          <UrgentField checked={urgent} onChange={setUrgent} />
          <Textarea
            label={t("new.address")}
            value={address}
            placeholder={terms.data?.delivery_address ?? undefined}
            onChange={(event) => setAddress(event.target.value)}
          />
          <Textarea
            label={t("new.note")}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-2">
            <NativeSelect
              label={t("new.currency")}
              value={currency}
              onChange={(event) => setCurrency(event.target.value)}
            >
              <option value="">
                {ownCurrency
                  ? `${ownCurrency} — ${t("new.currencyOwn")}`
                  : t("new.currencyOwn")}
              </option>
              {CURRENCY_CODES.filter((code) => code !== ownCurrency).map(
                (code) => (
                  <option key={code} value={code}>
                    {code} — {currencyLabel(code, i18n.language)}
                  </option>
                ),
              )}
            </NativeSelect>
            {currency.trim().length === 3 ? (
              <Input
                label={t("new.rate")}
                inputMode="decimal"
                value={shownRate}
                onChange={(event) => setRate(event.target.value)}
              />
            ) : null}
          </div>
        </Card>

        <Card className="flex flex-col gap-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="m-0 text-base font-semibold">{t("new.lines")}</h2>
            <Button
              variant="outline"
              disabled={!partnerId}
              onClick={() => void loadLastTime()}
            >
              {t("new.asLastTime")}
            </Button>
          </div>
          <OrderLinesEditor
            lines={lines}
            partnerId={partnerId}
            currency={orderCurrency}
            onChange={setLines}
            supply={{ dispatchLocationId: null, wantedOn: promised }}
          />
        </Card>
      </fieldset>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {!ready ? (
          <SaveHint
            partnerId={partnerId}
            unfinished={unfinished}
            runDayMissing={runDayMissing}
            termsInvalid={!paymentDays.valid}
          />
        ) : null}
        <Button
          variant="outline"
          disabled={!ready || create.isPending}
          onClick={() => submit(true)}
        >
          {t("new.saveOffer")}
        </Button>
        <Button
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
