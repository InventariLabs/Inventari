import { useId } from "react";
import { useTranslation } from "react-i18next";

import {
  CURRENCY_CODES,
  Checkbox,
  DateInput,
  Input,
  NativeSelect,
  Textarea,
  currencyLabel,
  formatDateInZone,
  useOrganizationCurrency,
} from "@/module-sdk";
import { Disclosure } from "@/modules/shared/components/Disclosure";

import type { Terms } from "../api/sales";
import { FULFILLMENTS, isPickup, type Fulfillment } from "../lib/fulfillments";
import type { OrderForm } from "../lib/orderForm";
import { termsDaysOf } from "../lib/terms";
import { UrgentField } from "./Urgent";

interface FieldsProps {
  form: OrderForm;
  onChange: (patch: Partial<OrderForm>) => void;
  /** The customer's own terms, which the order takes where a field is empty. */
  terms: Terms | null | undefined;
  /** The rate the order is saved with: typed, or the last one used. */
  rate: string;
}

/** The new order form of a business: every field of the order at once. */
export function BusinessOrderFields(props: FieldsProps) {
  const { t } = useTranslation("sales");
  const { form, onChange, terms } = props;
  return (
    <>
      <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-2">
        <DateInput
          label={t("new.promised")}
          value={form.promised}
          onChange={(promised) => onChange({ promised })}
        />
        <ReferenceField {...props} />
        <TermsField {...props} />
        <ValidUntilField {...props} />
        <FulfillmentField label={t("new.fulfillment")} {...props} />
      </div>
      <UrgentField
        checked={form.urgent}
        onChange={(urgent) => onChange({ urgent })}
      />
      <Textarea
        label={t("new.address")}
        value={form.address}
        placeholder={terms?.delivery_address ?? undefined}
        onChange={(event) => onChange({ address: event.target.value })}
      />
      <NoteField {...props} />
      <CurrencyFields {...props} />
    </>
  );
}

/**
 * The new order form of a home: for when, collected or delivered and a note.
 * The rest is folded, and the fold names each value it holds, so nothing is
 * saved with the order that the form does not show.
 */
export function HomeOrderFields({
  termsFailed,
  discounts,
  onDiscounts,
  ...props
}: FieldsProps & {
  termsFailed: boolean;
  /** Whether the lines ask for a discount. */
  discounts: boolean;
  onDiscounts: (shown: boolean) => void;
}) {
  const { t } = useTranslation("sales");
  const { form, onChange, terms } = props;
  const addressHintId = useId();
  const held = useFoldedValues({ ...props, termsFailed });
  return (
    <>
      <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-2">
        <DateInput
          label={t("new.home.promised")}
          value={form.promised}
          onChange={(promised) => onChange({ promised })}
        />
        <FulfillmentField label={t("new.home.fulfillment")} {...props} />
      </div>
      {isPickup(form.fulfillment) ? null : (
        <div className="flex flex-col gap-1">
          <Textarea
            label={t("new.address")}
            value={form.address}
            placeholder={terms?.delivery_address ?? undefined}
            aria-describedby={addressHintId}
            onChange={(event) => onChange({ address: event.target.value })}
          />
          <p id={addressHintId} className="m-0 text-sm text-on-muted">
            {t("new.home.addressHint")}
          </p>
        </div>
      )}
      <NoteField {...props} />
      <Disclosure
        title={t("new.home.more")}
        hint={held.length > 0 ? held.join(" · ") : t("new.home.moreHint")}
        bodyClassName="flex flex-col gap-4 space-y-0"
        data-testid="sales-new-more"
      >
        <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TermsField {...props} />
          <ReferenceField {...props} />
          <ValidUntilField {...props} />
        </div>
        <CurrencyFields {...props} />
        <Checkbox
          label={t("new.home.discounts")}
          checked={discounts}
          onChange={(event) => onDiscounts(event.target.checked)}
        />
        <UrgentField
          checked={form.urgent}
          onChange={(urgent) => onChange({ urgent })}
        />
      </Disclosure>
    </>
  );
}

/** Each value under the fold, named the way its field is. */
function useFoldedValues({
  form,
  terms,
  termsFailed,
  rate,
}: FieldsProps & { termsFailed: boolean }): string[] {
  const { t } = useTranslation("sales");
  const days = termsDaysOf(form.termsDays);
  const shownDays = days.valid
    ? (days.value ?? terms?.payment_terms_days)
    : t("new.termsRange");
  const values: [string, string | number | null | undefined][] = [
    [
      t("new.terms"),
      shownDays ?? (termsFailed ? t("new.home.termsFailed") : null),
    ],
    [t("new.reference"), form.reference.trim()],
    [
      t("new.validUntil"),
      form.validUntil && formatDateInZone(form.validUntil, undefined),
    ],
    [t("new.currency"), form.currency],
    [t("new.rate"), form.currency && (rate || "—")],
  ];
  const held = values
    .filter(([, value]) => value != null && value !== "")
    .map(([field, value]) => t("new.folded", { field, value }));
  return form.urgent ? [t("urgent.label"), ...held] : held;
}

function ReferenceField({ form, onChange }: FieldsProps) {
  const { t } = useTranslation("sales");
  return (
    <Input
      label={t("new.reference")}
      value={form.reference}
      onChange={(event) => onChange({ reference: event.target.value })}
    />
  );
}

function TermsField({ form, onChange, terms }: FieldsProps) {
  const { t } = useTranslation("sales");
  return (
    <Input
      label={t("new.terms")}
      inputMode="numeric"
      value={form.termsDays}
      error={
        termsDaysOf(form.termsDays).valid ? undefined : t("new.termsRange")
      }
      placeholder={
        terms?.payment_terms_days != null
          ? String(terms.payment_terms_days)
          : undefined
      }
      onChange={(event) => onChange({ termsDays: event.target.value })}
    />
  );
}

function ValidUntilField({ form, onChange }: FieldsProps) {
  const { t } = useTranslation("sales");
  return (
    <DateInput
      label={t("new.validUntil")}
      value={form.validUntil}
      onChange={(validUntil) => onChange({ validUntil })}
    />
  );
}

function FulfillmentField({
  label,
  form,
  onChange,
}: FieldsProps & { label: string }) {
  const { t } = useTranslation("sales");
  return (
    <NativeSelect
      label={label}
      value={form.fulfillment}
      onChange={(event) =>
        onChange({ fulfillment: event.target.value as Fulfillment })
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
  );
}

function NoteField({ form, onChange }: FieldsProps) {
  const { t } = useTranslation("sales");
  return (
    <Textarea
      label={t("new.note")}
      value={form.note}
      onChange={(event) => onChange({ note: event.target.value })}
    />
  );
}

function CurrencyFields({ form, onChange, rate }: FieldsProps) {
  const { t, i18n } = useTranslation("sales");
  const ownCurrency = useOrganizationCurrency();
  return (
    <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-2">
      <NativeSelect
        label={t("new.currency")}
        value={form.currency}
        onChange={(event) => onChange({ currency: event.target.value })}
      >
        <option value="">
          {ownCurrency
            ? `${ownCurrency} — ${t("new.currencyOwn")}`
            : t("new.currencyOwn")}
        </option>
        {CURRENCY_CODES.filter((code) => code !== ownCurrency).map((code) => (
          <option key={code} value={code}>
            {code} — {currencyLabel(code, i18n.language)}
          </option>
        ))}
      </NativeSelect>
      {form.currency.trim().length === 3 ? (
        <Input
          label={t("new.rate")}
          inputMode="decimal"
          value={rate}
          onChange={(event) => onChange({ rate: event.target.value })}
        />
      ) : null}
    </div>
  );
}
