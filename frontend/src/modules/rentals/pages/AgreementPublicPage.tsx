import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

// A page without an account imports from the public SDK: `@/module-sdk` carries the
// whole application with it.
import {
  formatQuantityLocale,
  apiErrorStatus,
  Button,
  Card,
  CardContent,
  downloadBlob,
  extractApiError,
  formatDateInZone,
  LoadingSpinner,
  PUBLIC_LINK_HEADER,
  publicApi,
  PublicPageFailed,
  PublicPageFrame,
  queryKeys,
  Textarea,
  UnknownPublicLink,
  useAppMutation,
  usePublicLinkToken,
  type components,
} from "@/module-public-sdk";

import { TermsText } from "../components/TermsText";

type Agreement = components["schemas"]["AgreementPage"];

const API = "/public/rentals/agreement";

/** What a link to one rental agreement opens. Declared in `../public.ts`. */
export default function AgreementPublicPage() {
  const { t } = useTranslation("rentals");
  const token = usePublicLinkToken();
  const headers = { [PUBLIC_LINK_HEADER]: token };
  const key = queryKeys.publicPage.read("rentals", token);
  const agreement = useQuery({
    queryKey: key,
    queryFn: async () =>
      (await publicApi.get<Agreement>(API, { headers })).data,
    enabled: Boolean(token),
    retry: false,
  });
  const confirm = useAppMutation(
    async () =>
      (await publicApi.post<Agreement>(`${API}/confirm`, null, { headers }))
        .data,
    (qc, data) => qc.setQueryData(key, data),
  );
  const report = useAppMutation(
    async (message: string) =>
      (
        await publicApi.post<Agreement>(
          `${API}/problem`,
          { message },
          { headers },
        )
      ).data,
    (qc, data) => qc.setQueryData(key, data),
  );

  // Only "not found" is a verdict on the link; anything else may pass.
  if (!token || apiErrorStatus(agreement.error) === 404) {
    return <UnknownPublicLink />;
  }
  if (agreement.isPending) return <LoadingSpinner fullScreen />;
  if (!agreement.data) {
    return (
      <PublicPageFailed
        message={extractApiError(agreement.error, t("public.loadFailed"))}
        onRetry={() => void agreement.refetch()}
      />
    );
  }
  const data = agreement.data;
  return (
    <PublicPageFrame
      owner={{ name: data.shop_name, theme: data.theme }}
      title={t("public.title", { number: data.number })}
      footer={<p className="m-0">{t("public.poweredBy")}</p>}
    >
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        <Summary data={data} />
        <PdfButton number={data.number} headers={headers} />
        {data.additional_terms || data.terms ? (
          <Card className="p-4">
            <CardContent className="flex flex-col gap-4">
              <Terms title={t("terms.title")} html={data.terms} />
              {data.additional_terms ? (
                <Terms
                  title={t("papers.additional")}
                  html={data.additional_terms}
                />
              ) : null}
            </CardContent>
          </Card>
        ) : null}
        <Answer
          data={data}
          confirming={confirm.isPending}
          onConfirm={() => confirm.mutate()}
          reporting={report.isPending}
          onReport={(message, onSent) =>
            report.mutate(message, { onSuccess: onSent })
          }
        />
      </div>
    </PublicPageFrame>
  );
}

function Terms({ title, html }: { title: string; html: string }) {
  if (!html) return null;
  return (
    <section>
      <h2 className="m-0 mb-1 text-sm md:text-base font-semibold text-on">
        {title}
      </h2>
      <TermsText html={html} />
    </section>
  );
}

/** What is rented, when, and what it costs. */
function Summary({ data }: { data: Agreement }) {
  const { t, i18n } = useTranslation("rentals");
  const money = (value: string) =>
    new Intl.NumberFormat(
      i18n.language,
      data.currency
        ? { style: "currency", currency: data.currency }
        : { minimumFractionDigits: 2 },
    ).format(Number(value));
  const moment = (at: string) =>
    formatDateInZone(at, data.timezone, { variant: "datetime" });
  const extras = [
    { label: t("public.deposit"), value: data.deposit },
    { label: t("public.lateFeePerDay"), value: data.late_fee_per_day },
  ].filter((row) => Number(row.value) > 0);
  return (
    <>
      <Box label={t("public.things")}>
        <ul className="m-0 list-none p-0">
          {data.things.map((thing) => (
            <li key={thing.name} className="py-0.5 font-semibold">
              {thing.quantity > 1
                ? `${thing.name} × ${formatQuantityLocale(thing.quantity)}`
                : thing.name}
            </li>
          ))}
        </ul>
      </Box>
      <Box label={t("public.period")}>
        <p className="m-0 font-semibold">
          {moment(data.starts_at)} – {moment(data.ends_at)}
        </p>
      </Box>
      <Box label={t("public.charges")}>
        <div className="flex justify-between gap-3 font-semibold">
          <span>{t("public.rental")}</span>
          <span className="whitespace-nowrap tabular-nums">
            {money(data.total)}
          </span>
        </div>
        {extras.map((row) => (
          <div
            key={row.label}
            className="mt-1 flex justify-between gap-3 text-sm text-on-secondary"
          >
            <span>{row.label}</span>
            <span className="whitespace-nowrap tabular-nums">
              {money(row.value)}
            </span>
          </div>
        ))}
      </Box>
    </>
  );
}

function Box({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Card className="p-4">
      <CardContent className="text-on [overflow-wrap:anywhere]">
        <p className="m-0 mb-1 text-sm text-on-muted">{label}</p>
        {children}
      </CardContent>
    </Card>
  );
}

function PdfButton({
  number,
  headers,
}: {
  number: string;
  headers: Record<string, string>;
}) {
  const { t } = useTranslation("rentals");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function download() {
    setBusy(true);
    setFailed(false);
    try {
      const response = await publicApi.get<Blob>(`${API}/pdf`, {
        headers,
        responseType: "blob",
      });
      downloadBlob(response.data, `${number.replaceAll("/", "-")}.pdf`);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        type="button"
        variant="outline"
        isLoading={busy}
        onClick={() => void download()}
      >
        {t("public.readPdf")}
      </Button>
      {failed ? (
        <p role="alert" className="m-0 text-sm text-on-danger">
          {t("detail.printFailed")}
        </p>
      ) : null}
    </div>
  );
}

/** Confirming the agreement, or saying what is wrong with it. */
function Answer({
  data,
  confirming,
  onConfirm,
  reporting,
  onReport,
}: {
  data: Agreement;
  confirming: boolean;
  onConfirm: () => void;
  reporting: boolean;
  onReport: (message: string, onSent: () => void) => void;
}) {
  const { t } = useTranslation("rentals");
  const [writing, setWriting] = useState(false);
  const [message, setMessage] = useState("");
  if (data.confirmed_at) {
    return (
      <div
        role="status"
        className="rounded-xl bg-success-50 p-4 text-center text-on-success"
      >
        <p className="m-0 font-semibold">{t("public.confirmed")}</p>
        <p className="m-0 text-sm">
          {formatDateInZone(data.confirmed_at, data.timezone, {
            variant: "datetime",
          })}
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2.5">
      {data.problem_at ? (
        <p role="status" className="m-0 text-sm text-on-warning">
          {t("public.problemSent")}
        </p>
      ) : null}
      <p className="m-0 text-sm text-on">{t("public.confirmHint")}</p>
      <Button
        type="button"
        variant="primary"
        className="w-full"
        isLoading={confirming}
        onClick={onConfirm}
      >
        {t("public.confirm")}
      </Button>
      {writing ? (
        <>
          <Textarea
            label={t("public.problemLabel")}
            maxLength={2000}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            className="w-full"
            disabled={!message.trim()}
            isLoading={reporting}
            onClick={() =>
              onReport(message.trim(), () => {
                setWriting(false);
                setMessage("");
              })
            }
          >
            {t("public.problemSend")}
          </Button>
        </>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={() => setWriting(true)}
        >
          {t("public.problem")}
        </Button>
      )}
    </div>
  );
}
