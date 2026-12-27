import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";

import {
  Button,
  Card,
  InlineQueryError,
  QueryResult,
  buttonVariants,
  formatQuantityLocale,
  useCanWrite,
  useOrganizationCurrency,
  type SlotDataMap,
} from "@/module-sdk";

import type { Terms } from "../api/sales";
import { GoodsAtPartner } from "./GoodsAtPartner";
import { OrderStateBadge } from "./OrderStateBadge";
import { StandingOrders } from "./StandingOrders";
import { usePartnerSales, useTerms } from "../hooks/useSales";
import { useMoney } from "../lib/money";
import { TermsForm } from "./TermsForm";
import { useState } from "react";

/** A partner's sales: terms, orders, the month's sales and what is owed, with two ways to order. */
export function PartnerSales({ data }: { data: SlotDataMap["partner_tab"] }) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const { partner } = data;
  const canWrite = useCanWrite("sales");
  const organizationCurrency = useOrganizationCurrency();
  const sales = usePartnerSales(partner.id);
  const terms = useTerms(partner.id);
  const [editing, setEditing] = useState(false);
  const currency = terms.data?.currency ?? organizationCurrency;

  return (
    <div className="flex flex-col gap-4">
      <GoodsAtPartner key={partner.id} partnerId={partner.id} />
      <QueryResult query={sales}>
        {(summary) => (
          <>
            <Card className="flex flex-wrap items-center gap-4 p-4">
              <Figure
                label={t("partner.monthSales")}
                value={money(summary.month_sales, organizationCurrency)}
                note={t("partner.monthSalesNote")}
              />
              <Figure
                label={t("partner.owed")}
                value={money(summary.owed_now, organizationCurrency)}
              />
              {canWrite ? (
                <span className="ml-auto flex flex-wrap gap-2">
                  {summary.last_order_id ? (
                    <Link
                      to={`/sales/orders/new?partner_id=${partner.id}&as_last_time=1`}
                      className={buttonVariants({ variant: "outline" })}
                    >
                      {t("partner.asLastTime")}
                    </Link>
                  ) : null}
                  <Link
                    to={`/sales/orders/new?partner_id=${partner.id}`}
                    className={buttonVariants({ variant: "primary" })}
                  >
                    {t("partner.newOrder")}
                  </Link>
                </span>
              ) : null}
            </Card>
            <Card className="p-0">
              <h2 className="m-0 px-4 pt-4 text-sm md:text-base font-semibold">
                {t("partner.orders")}
              </h2>
              {summary.orders.length === 0 ? (
                <p className="m-0 px-4 py-3 text-sm text-on-muted">
                  {t("partner.noOrders")}
                </p>
              ) : (
                <ul className="m-0 mt-2 list-none p-0">
                  {summary.orders.map((order) => (
                    <li key={order.id} className="border-t border-border">
                      <Link
                        to={`/sales/orders/${order.id}`}
                        className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm no-underline"
                      >
                        <span className="font-semibold">{order.number}</span>
                        <OrderStateBadge
                          state={order.shipping_state}
                          late={order.late}
                          fulfillment={order.fulfillment}
                        />
                        <span className="ml-auto tabular-nums">
                          {money(order.total_gross, order.currency)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        )}
      </QueryResult>
      <Card className="flex flex-col gap-2 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="m-0 text-sm md:text-base font-semibold">
            {t("partner.terms")}
          </h2>
          {canWrite ? (
            <Button
              variant="outline"
              // A form over terms that were not read would open blank.
              disabled={terms.data === undefined}
              onClick={() => setEditing(true)}
            >
              {t("common.edit")}
            </Button>
          ) : null}
        </div>
        {terms.data !== undefined ? (
          <TermsSummary terms={terms.data} />
        ) : terms.isError ? (
          <InlineQueryError
            error={terms.error}
            onRetry={() => void terms.refetch()}
          />
        ) : null}
      </Card>
      <StandingOrders
        partnerId={partner.id}
        canWrite={canWrite}
        currency={currency}
      />
      {editing ? (
        <TermsForm
          partnerId={partner.id}
          terms={terms.data ?? null}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </div>
  );
}

/** The terms as stored; `null` is a customer with none. */
function TermsSummary({ terms }: { terms: Terms | null }) {
  const { t } = useTranslation("sales");
  const termsDays = terms?.payment_terms_days;
  const days =
    termsDays != null ? t("detail.termsDays", { count: termsDays }) : null;
  return (
    <>
      <p className="m-0 text-sm text-on-secondary">
        {days != null
          ? t("partner.paymentTerm", { days })
          : t("partner.noTerms")}
      </p>
      {terms?.delivery_address ? (
        <p className="m-0 whitespace-pre-line text-sm text-on-secondary">
          {terms.delivery_address}
        </p>
      ) : null}
      {terms?.min_shelf_life_percent ? (
        <p className="m-0 text-sm text-on-secondary">
          {t("partner.shelfLifeShown", {
            percent: formatQuantityLocale(terms.min_shelf_life_percent, 1),
          })}
        </p>
      ) : null}
      {terms?.standing_as_offer ? (
        <p className="m-0 text-sm text-on-secondary">
          {t("partner.standingAsOffer")}
        </p>
      ) : null}
    </>
  );
}

function Figure({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <div className="flex flex-col">
      <span className="text-sm text-on-muted">{label}</span>
      <span className="text-lg font-semibold tabular-nums">{value}</span>
      {note ? <span className="text-xs text-on-muted">{note}</span> : null}
    </div>
  );
}
