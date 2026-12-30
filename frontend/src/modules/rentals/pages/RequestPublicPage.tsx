import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Phone } from "lucide-react";
import { toast } from "sonner";

// A page without an account imports from the public SDK: `@/module-sdk` carries the
// whole application with it.
import {
  apiErrorStatus,
  Badge,
  Button,
  Card,
  copyTextOrExplain,
  extractApiError,
  formatQuantityLocale,
  LoadingSpinner,
  PUBLIC_LINK_HEADER,
  publicApi,
  PublicPageFailed,
  PublicPageFrame,
  queryKeys,
  UnknownPublicLink,
  useAppMutation,
  usePublicLinkToken,
} from "@/module-public-sdk";

import {
  REQUEST_API,
  usePublicMoney,
  type PublicRequest,
} from "../lib/customerPage";
import { chargedDays, longRange } from "../lib/days";

/** What the link to one sent request opens. Declared in `../public.ts`. */
export default function RequestPublicPage() {
  const { t } = useTranslation("rentals");
  const token = usePublicLinkToken();
  const headers = { [PUBLIC_LINK_HEADER]: token };
  const key = queryKeys.publicPage.read("rentals", token);
  const request = useQuery({
    queryKey: key,
    queryFn: async () =>
      (await publicApi.get<PublicRequest>(REQUEST_API, { headers })).data,
    enabled: Boolean(token),
    retry: false,
  });
  const withdraw = useAppMutation(
    async () =>
      (
        await publicApi.post<PublicRequest>(`${REQUEST_API}/withdraw`, null, {
          headers,
        })
      ).data,
    (qc, data) => qc.setQueryData(key, data),
  );

  // Only "not found" is a verdict on the link; anything else may pass.
  if (!token || apiErrorStatus(request.error) === 404) {
    return <UnknownPublicLink />;
  }
  if (request.isPending) return <LoadingSpinner fullScreen />;
  if (!request.data) {
    return (
      <PublicPageFailed
        message={extractApiError(request.error, t("public.loadFailed"))}
        onRetry={() => void request.refetch()}
      />
    );
  }
  const data = request.data;
  return (
    <PublicPageFrame
      owner={data.owner}
      title={t("request.title")}
      footer={
        <p className="m-0">
          {data.status === "WAITING" ? `${t("catalogue.footer")} ` : null}
          {t("catalogue.kept")}
        </p>
      }
    >
      <div className="mx-auto flex w-full max-w-xl flex-col gap-3 text-on">
        <Outcome data={data} />
        <Summary data={data} />
        {data.phone ? (
          <a
            href={`tel:${data.phone.replace(/\s/g, "")}`}
            className="flex min-h-touch items-center justify-center gap-2 font-semibold text-on-primary"
          >
            <Phone size={16} aria-hidden />
            {data.phone}
          </a>
        ) : null}
        <CopyLink />
        {data.status === "WAITING" ? (
          <Withdraw
            busy={withdraw.isPending}
            onWithdraw={() => withdraw.mutate()}
          />
        ) : null}
      </div>
    </PublicPageFrame>
  );
}

const STATUS_COLOUR = {
  WAITING: "warning",
  ACCEPTED: "success",
  DECLINED: "secondary",
  EXPIRED: "secondary",
  WITHDRAWN: "secondary",
  CANCELLED: "secondary",
} as const;

const STATUS_WORD = {
  WAITING: "request.status.WAITING",
  ACCEPTED: "request.status.ACCEPTED",
  DECLINED: "request.status.DECLINED",
  EXPIRED: "request.status.EXPIRED",
  WITHDRAWN: "request.status.WITHDRAWN",
  CANCELLED: "request.status.CANCELLED",
} as const;

function useSentence(data: PublicRequest): string {
  const { t, i18n } = useTranslation("rentals");
  const days = longRange(data.start_date, data.end_date, i18n.language);
  if (data.status === "WAITING") {
    return data.answer_to
      ? t("request.text.waitingEmail", { days, email: data.answer_to })
      : t("request.text.waitingPhone", { days });
  }
  if (data.status === "ACCEPTED") {
    const booked = t("request.text.accepted", { days });
    return data.agreement_sent_to
      ? `${booked} ${t("request.text.agreementSent", { email: data.agreement_sent_to })}`
      : booked;
  }
  const SENTENCE = {
    DECLINED: "request.text.declined",
    EXPIRED: "request.text.expired",
    WITHDRAWN: "request.text.withdrawn",
    CANCELLED: "request.text.cancelled",
  } as const;
  return t(SENTENCE[data.status]);
}

function Outcome({ data }: { data: PublicRequest }) {
  const { t } = useTranslation("rentals");
  const sentence = useSentence(data);
  return (
    <div className="flex flex-col items-start gap-2" role="status">
      <Badge variant={STATUS_COLOUR[data.status]}>
        {t(STATUS_WORD[data.status])}
      </Badge>
      <p className="m-0 text-sm">{sentence}</p>
    </div>
  );
}

function Summary({ data }: { data: PublicRequest }) {
  const { t, i18n } = useTranslation("rentals");
  const money = usePublicMoney(data.currency);
  return (
    <Card className="flex flex-col gap-2 p-4 text-sm [overflow-wrap:anywhere]">
      <ul className="m-0 list-none p-0">
        {data.lines.map((line) => (
          <li key={line.name} className="py-0.5 font-semibold">
            {line.quantity > 1
              ? `${line.name} × ${formatQuantityLocale(line.quantity)}`
              : line.name}
          </li>
        ))}
      </ul>
      <p className="m-0">
        {longRange(data.start_date, data.end_date, i18n.language)}
        {" · "}
        {t("request.dayCount", {
          count: chargedDays(data.start_date, data.end_date),
        })}
      </p>
      {data.delivery ? (
        <p className="m-0">
          {t("requests.delivery", { address: data.delivery_address ?? "" })}
        </p>
      ) : null}
      {data.total == null ? null : (
        <div className="flex justify-between gap-3 border-t border-border pt-2 font-semibold">
          <span>{t("catalogue.rental")}</span>
          <span className="whitespace-nowrap tabular-nums">
            {money(data.total)}
          </span>
        </div>
      )}
      {data.partly_priced ? (
        <p className="m-0 text-on-muted">{t("catalogue.partlyPriced")}</p>
      ) : null}
      {Number(data.deposit) > 0 ? (
        <div className="flex justify-between gap-3">
          <span>{t("catalogue.deposit")}</span>
          <span className="whitespace-nowrap tabular-nums">
            {money(data.deposit ?? 0)}
          </span>
        </div>
      ) : null}
    </Card>
  );
}

function CopyLink() {
  const { t } = useTranslation(["rentals", "common"]);
  return (
    <>
      <p className="m-0 text-sm text-on-secondary">{t("request.keepLink")}</p>
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          void copyTextOrExplain(
            window.location.href,
            t("common:copy.failed"),
          ).then((copied) => {
            if (copied) toast.success(t("common:publicLink.copied"));
          });
        }}
      >
        {t("request.copyLink")}
      </Button>
    </>
  );
}

/** Withdrawing asks once more: it deletes the name and contact for good. */
function Withdraw({
  busy,
  onWithdraw,
}: {
  busy: boolean;
  onWithdraw: () => void;
}) {
  const { t } = useTranslation("rentals");
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button
        type="button"
        variant="ghostDanger"
        onClick={() => setAsking(true)}
      >
        {t("request.withdraw")}
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface-card p-3">
      <p className="m-0 text-sm">{t("request.withdrawQuestion")}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => setAsking(false)}
        >
          {t("request.keep")}
        </Button>
        <Button
          type="button"
          variant="ghostDanger"
          isLoading={busy}
          onClick={onWithdraw}
        >
          {t("request.withdraw")}
        </Button>
      </div>
    </div>
  );
}
