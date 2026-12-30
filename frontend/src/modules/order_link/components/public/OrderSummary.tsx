import { useTranslation } from "react-i18next";

import { Button, Card, formatLocale } from "@/module-public-sdk";

import type { PageBasket, PageOrder } from "../../api/publicOrder";
import { useRefusalText } from "../../hooks/usePublicOrder";
import { formatDay, formatMoney } from "../../lib/format";

/** The server's total of what is filled in, and "send". */
export function OrderSummary({
  count,
  priced,
  taxed,
  priceError,
  canEmail,
  waiting,
  sendError,
  sending,
  blocked,
  changing,
}: {
  count: number;
  priced: PageBasket | undefined;
  /** Whether the seller adds tax, so net and tax are worth naming. */
  taxed: boolean;
  priceError: unknown;
  canEmail: boolean;
  /** Orders that go on waiting beside the one sent from here. */
  waiting: PageOrder[];
  sendError: unknown;
  sending: boolean;
  blocked: boolean;
  /** Sending replaces a waiting order. */
  changing: boolean;
}) {
  const { t, i18n } = useTranslation("order_link");
  const refusal = useRefusalText();
  const money = (amount: string) =>
    formatMoney(amount, priced?.currency ?? null, i18n.language);
  const named = waiting.map((order) => {
    const day = order.promised_date ?? order.wanted_date;
    return day
      ? `${order.number} (${formatDay(day, formatLocale())})`
      : order.number;
  });

  return (
    <Card className="flex flex-col gap-3 p-4">
      {count === 0 ? null : (
        <div aria-live="polite" className="flex flex-col gap-2 text-sm">
          <h2 className="m-0 text-sm md:text-base font-semibold">
            {t("public.items", { count })}
          </h2>
          {priced ? (
            <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 tabular-nums">
              {taxed ? (
                <>
                  <dt>{t("public.net")}</dt>
                  <dd className="m-0 text-right">{money(priced.total_net)}</dd>
                  <dt>{t("public.vat")}</dt>
                  <dd className="m-0 text-right">{money(priced.total_tax)}</dd>
                </>
              ) : null}
              <dt className="font-semibold">{t("public.total")}</dt>
              <dd className="m-0 text-right text-base font-semibold">
                {money(priced.total_gross)}
              </dd>
            </dl>
          ) : priceError ? (
            <p role="alert" className="m-0 text-on-danger">
              {refusal(priceError)}
            </p>
          ) : (
            <p className="m-0 text-on-muted">{t("public.pricing")}</p>
          )}
        </div>
      )}
      <p className="m-0 text-xs text-on-muted">
        {canEmail ? t("public.deliveryNote") : t("public.deliveryNoteNoEmail")}
      </p>
      {count && named.length ? (
        <p className="m-0 rounded-lg bg-amber-100 p-3 text-sm text-on">
          {t("public.alsoWaiting", { orders: named.join(", ") })}
        </p>
      ) : null}
      {sendError ? (
        <p role="alert" className="m-0 text-sm text-on-danger">
          {refusal(sendError)}
        </p>
      ) : null}
      <Button type="submit" isLoading={sending} disabled={!count || blocked}>
        {t(changing ? "public.sendChange" : "public.send")}
      </Button>
    </Card>
  );
}
