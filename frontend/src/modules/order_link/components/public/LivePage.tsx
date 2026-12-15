import { useState } from "react";
import { useTranslation } from "react-i18next";

import { CardTitle } from "@/module-public-sdk";

import type { PageContent, PageSeller } from "../../api/publicOrder";
import { OrderForm } from "./OrderForm";
import { OrderHistory } from "./OrderHistory";
import { SentView } from "./SentView";

/** The page behind a working link: order, then what became of the orders. */
export function LivePage({
  token,
  seller,
  content,
}: {
  token: string;
  seller: PageSeller;
  content: PageContent;
}) {
  const { t } = useTranslation("order_link");
  const [sent, setSent] = useState<{ id: string; mailed: boolean } | null>(
    null,
  );
  const sentOrder = content.orders.find((order) => order.id === sent?.id);

  return (
    <div className="min-h-screen bg-surface">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="m-0 text-sm font-semibold text-on-secondary">
              {seller.name}
            </p>
            <p className="m-0 mt-1 text-xs text-on-muted">
              {t("public.orderFor")}
            </p>
            <CardTitle as="h1" className="break-words text-xl">
              {content.customer_name}
            </CardTitle>
          </div>
          <div className="flex flex-col items-end text-sm">
            {seller.phone ? (
              <a
                className="flex min-h-11 items-center text-on md:min-h-0"
                href={`tel:${seller.phone.replace(/\s+/g, "")}`}
              >
                {seller.phone}
              </a>
            ) : null}
            {seller.email ? (
              <a
                className="flex min-h-11 items-center break-all text-on md:min-h-0"
                href={`mailto:${seller.email}`}
              >
                {seller.email}
              </a>
            ) : null}
          </div>
        </header>

        {sent && sentOrder ? (
          <SentView
            token={token}
            seller={seller.name}
            order={sentOrder}
            mailed={sent.mailed}
            waitingLimit={content.waiting_limit}
            onAnother={() => setSent(null)}
          />
        ) : (
          <>
            <OrderForm
              token={token}
              content={content}
              onSent={(order) =>
                setSent({ id: order.order_id, mailed: order.receipt_mailed })
              }
            />
            <OrderHistory token={token} orders={content.orders} />
          </>
        )}

        <footer className="flex flex-col gap-1 border-t border-border pt-3 text-xs text-on-muted">
          <p className="m-0">
            {t("footer.onlyFor", {
              customer: content.customer_name,
              seller: seller.name,
            })}
          </p>
          <p className="m-0">{t("footer.poweredBy")}</p>
        </footer>
      </div>
    </div>
  );
}
