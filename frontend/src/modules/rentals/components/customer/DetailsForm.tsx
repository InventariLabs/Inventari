import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  Input,
  PUBLIC_LINK_HEADER,
  publicApi,
  Textarea,
  useAppMutation,
  type components,
} from "@/module-public-sdk";

import {
  basketLines,
  CATALOGUE_API,
  newSubmissionId,
  type Basket,
  type Catalogue,
  type Estimate,
} from "../../lib/customerPage";
import { CostSummary } from "./CostSummary";

type RequestSent = components["schemas"]["RequestSent"];

const EMPTY = {
  name: "",
  tax_id: "",
  phone: "",
  email: "",
  delivery_address: "",
  note: "",
};

/**
 * What has been typed, kept by the page so that a step back to the list loses
 * nothing. The submission's id stays with it: a second try is the same request.
 */
export function newDetails() {
  return {
    submissionId: newSubmissionId(),
    company: false,
    delivery: false,
    fields: EMPTY,
  };
}

export type Details = ReturnType<typeof newDetails>;

/** Two answers to one question, as two buttons of which one is pressed. */
function Choice({
  legend,
  options,
  second,
  onSecond,
}: {
  legend: string;
  options: [string, string];
  second: boolean;
  onSecond: (second: boolean) => void;
}) {
  return (
    <fieldset className="m-0 border-0 p-0">
      <legend className="mb-2 p-0 text-sm font-semibold">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((label, index) => {
          const pressed = second === (index === 1);
          return (
            <Button
              key={label}
              type="button"
              variant={pressed ? "primary" : "outline"}
              aria-pressed={pressed}
              className="rounded-full"
              onClick={() => onSecond(index === 1)}
            >
              {label}
            </Button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Who asks, how to reach them and how the things get to them. */
export function DetailsForm({
  token,
  catalogue,
  basket,
  estimate,
  details,
  onDetails,
  onTerms,
  onSent,
}: {
  token: string;
  catalogue: Catalogue;
  basket: Basket;
  estimate: Estimate | undefined;
  details: Details;
  onDetails: (details: Details) => void;
  onTerms: () => void;
  onSent: (requestToken: string) => void;
}) {
  const { t } = useTranslation("rentals");
  const { submissionId, company, delivery, fields } = details;
  const field = (name: keyof typeof EMPTY) => ({
    value: fields[name],
    onChange: (event: { target: { value: string } }) =>
      onDetails({
        ...details,
        fields: { ...fields, [name]: event.target.value },
      }),
  });
  const send = useAppMutation(
    async () =>
      (
        await publicApi.post<RequestSent>(
          `${CATALOGUE_API}/requests`,
          {
            ...fields,
            submission_id: submissionId,
            company,
            delivery,
            start_date: basket.start,
            end_date: basket.end,
            lines: basketLines(basket),
          },
          { headers: { [PUBLIC_LINK_HEADER]: token } },
        )
      ).data,
    () => {},
  );
  const priced = estimate?.total != null;

  function submit(event: FormEvent) {
    event.preventDefault();
    send.mutate(undefined, { onSuccess: (sent) => onSent(sent.token) });
  }

  const label = !catalogue.show_prices
    ? t("catalogue.askQuote")
    : priced
      ? t("catalogue.send")
      : t("catalogue.borrow");

  return (
    <form className="flex flex-col gap-4 text-on" onSubmit={submit}>
      <h2 className="m-0 text-base md:text-lg font-semibold">
        {t("catalogue.yourDetails")}
      </h2>
      <Choice
        legend={t("catalogue.who")}
        options={[t("catalogue.person"), t("catalogue.company")]}
        second={company}
        onSecond={(value) => onDetails({ ...details, company: value })}
      />
      <Input
        label={company ? t("catalogue.companyName") : t("catalogue.name")}
        autoComplete={company ? "organization" : "name"}
        required
        maxLength={255}
        {...field("name")}
      />
      {company ? (
        <Input
          label={t("catalogue.taxId")}
          required
          maxLength={50}
          {...field("tax_id")}
        />
      ) : null}
      <Input
        label={t("catalogue.phone")}
        type="tel"
        autoComplete="tel"
        required
        maxLength={50}
        {...field("phone")}
      />
      <Input
        label={t("catalogue.email")}
        type="email"
        autoComplete="email"
        maxLength={255}
        {...field("email")}
      />
      {catalogue.delivery_offered ? (
        <Choice
          legend={t("catalogue.handOver")}
          options={[t("catalogue.collect"), t("catalogue.deliveryQuote")]}
          second={delivery}
          onSecond={(value) => onDetails({ ...details, delivery: value })}
        />
      ) : null}
      {delivery ? (
        <Input
          label={t("catalogue.address")}
          autoComplete="street-address"
          required
          maxLength={500}
          {...field("delivery_address")}
        />
      ) : null}
      <Textarea
        label={t("catalogue.note")}
        maxLength={1000}
        {...field("note")}
      />
      {estimate && catalogue.show_prices ? (
        <CostSummary estimate={estimate} delivery={delivery} />
      ) : null}
      <p className="m-0 rounded-lg bg-blue-50 p-3 text-sm text-on-info">
        {t("catalogue.notBooking")}
      </p>
      <p className="m-0 text-xs text-on-muted">
        {t("catalogue.privacy", { shop: catalogue.owner.name })}
      </p>
      {catalogue.terms ? (
        <Button type="button" variant="outline" onClick={onTerms}>
          {t("catalogue.readTerms")}
        </Button>
      ) : null}
      <Button type="submit" variant="primary" isLoading={send.isPending}>
        {label}
      </Button>
    </form>
  );
}
