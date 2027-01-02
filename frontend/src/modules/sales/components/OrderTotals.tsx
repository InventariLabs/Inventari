import { useTranslation } from "react-i18next";

import { cn } from "@/module-sdk";

import { useOrderTotals } from "../hooks/usePricedLines";
import { lineTouched, type LineDraft } from "../lib/lines";
import { useMoney } from "../lib/money";

/** Net, tax and gross of an order; a figure not known yet shows as a dash. */
export function OrderTotals({
  net,
  tax,
  gross,
  currency,
  className,
}: {
  net?: string;
  tax?: string;
  gross?: string;
  currency?: string | null;
  className?: string;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  return (
    <dl
      className={cn(
        "m-0 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm",
        className,
      )}
    >
      <dt className="text-on-muted">{t("detail.net")}</dt>
      <dd className="m-0 text-right tabular-nums">{money(net, currency)}</dd>
      <dt className="text-on-muted">{t("detail.tax")}</dt>
      <dd className="m-0 text-right tabular-nums">{money(tax, currency)}</dd>
      <dt className="font-semibold">{t("detail.gross")}</dt>
      <dd className="m-0 text-right font-semibold tabular-nums">
        {money(gross, currency)}
      </dd>
    </dl>
  );
}

/** What an order still being typed comes to, once anything is on its lines. */
export function DraftOrderTotals({
  lines,
  partnerId,
  currency,
  linesFailed,
}: {
  lines: LineDraft[];
  partnerId: string;
  currency?: string;
  /** The lines already say that the prices could not be worked out. */
  linesFailed: boolean;
}) {
  const { t } = useTranslation("sales");
  const { data, failed } = useOrderTotals(lines, partnerId, currency);
  if (!lines.some(lineTouched)) return null;
  return (
    <>
      {failed && !linesFailed ? (
        <p role="alert" className="m-0 text-sm text-on-danger">
          {t("new.pricesFailed")}
        </p>
      ) : null}
      <OrderTotals
        net={data?.total_net}
        tax={data?.total_tax}
        gross={data?.total_gross}
        currency={currency}
        className="border-t border-border pt-3"
      />
    </>
  );
}
