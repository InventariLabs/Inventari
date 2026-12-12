import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";

import {
  Button,
  Card,
  QueryResult,
  buttonVariants,
  useCanWrite,
  type SlotDataMap,
} from "@/module-sdk";

import { OrderStateBadge } from "./OrderStateBadge";
import { usePartnerSales, useTerms } from "../hooks/useSales";
import { formatMoney } from "../lib/money";
import { TermsForm } from "./TermsForm";
import { useState } from "react";

/** A partner's sales: terms, orders, the month's sales and what is owed, with two ways to order. */
export function PartnerSales({ data }: { data: SlotDataMap["partner_tab"] }) {
  const { t, i18n } = useTranslation("sales");
  const { partner } = data;
  const canWrite = useCanWrite("sales");
  const sales = usePartnerSales(partner.id);
  const terms = useTerms(partner.id);
  const [editing, setEditing] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      <QueryResult query={sales}>
        {(summary) => (
          <>
            <Card className="flex flex-wrap items-center gap-4 p-4">
              <Figure
                label={t("partner.monthSales")}
                value={formatMoney(summary.month_sales, null, i18n.language)}
              />
              <Figure
                label={t("partner.owed")}
                value={formatMoney(summary.owed_now, null, i18n.language)}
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
              <h2 className="m-0 px-4 pt-4 text-base font-semibold">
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
                        />
                        <span className="ml-auto tabular-nums">
                          {formatMoney(
                            order.total_gross,
                            order.currency,
                            i18n.language,
                          )}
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
          <h2 className="m-0 text-base font-semibold">{t("partner.terms")}</h2>
          {canWrite ? (
            <Button variant="outline" onClick={() => setEditing(true)}>
              {t("common.edit")}
            </Button>
          ) : null}
        </div>
        <p className="m-0 text-sm text-on-secondary">
          {terms.data?.payment_terms_days != null
            ? t("detail.termsDays", { count: terms.data.payment_terms_days })
            : t("partner.noTerms")}
        </p>
        {terms.data?.delivery_address ? (
          <p className="m-0 whitespace-pre-line text-sm text-on-secondary">
            {terms.data.delivery_address}
          </p>
        ) : null}
      </Card>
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

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-sm text-on-muted">{label}</span>
      <span className="text-lg font-semibold tabular-nums">{value}</span>
    </div>
  );
}
