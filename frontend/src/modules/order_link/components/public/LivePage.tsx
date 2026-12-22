import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Mail, Phone } from "lucide-react";

import { CardTitle } from "@/module-public-sdk";

import type { PageContent, PageSeller } from "../../api/publicOrder";
import { addsTax } from "../../lib/wanted";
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
  const sentShown = Boolean(sent && sentOrder);
  const taxed = addsTax(content.products);
  const topRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousView = useRef<boolean | null>(null);

  // The page stays where the last view was scrolled, so a new view would open
  // at its bottom. Bring its top back and put the reader on its heading.
  useEffect(() => {
    if (previousView.current !== null && previousView.current !== sentShown) {
      topRef.current?.scrollIntoView?.({ block: "start" });
      headingRef.current?.focus({ preventScroll: true });
    }
    previousView.current = sentShown;
  }, [sentShown]);

  return (
    <div className="min-h-screen bg-surface">
      <header className="border-b border-border bg-surface-card">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <p className="m-0 text-lg font-semibold text-on">{seller.name}</p>
            <CardTitle
              as="h1"
              className="break-words text-sm font-normal text-on-secondary"
            >
              {t("public.orderFor")}{" "}
              <strong className="text-on">{content.customer_name}</strong>
              {content.delivery_address ? (
                <span className="hidden lg:inline">
                  {" · "}
                  {t("public.headerDelivery", {
                    address: content.delivery_address,
                  })}
                </span>
              ) : null}
            </CardTitle>
          </div>
          <div className="flex flex-wrap gap-x-4 text-sm">
            {seller.phone ? (
              <a
                className="flex min-h-11 items-center gap-2 text-primary-700 md:min-h-0"
                href={`tel:${seller.phone.replace(/\s+/g, "")}`}
              >
                <Phone size={16} aria-hidden />
                {seller.phone}
              </a>
            ) : null}
            {seller.email ? (
              <a
                className="flex min-h-11 items-center gap-2 break-all text-primary-700 md:min-h-0"
                href={`mailto:${seller.email}`}
              >
                <Mail size={16} aria-hidden />
                {seller.email}
              </a>
            ) : null}
          </div>
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4">
        <div ref={topRef} className="flex flex-col gap-4">
          {sent && sentOrder ? (
            <>
              <SentView
                token={token}
                seller={seller.name}
                order={sentOrder}
                mailed={sent.mailed}
                headingRef={headingRef}
                onAnother={() => setSent(null)}
              />
              <div className="mx-auto w-full max-w-2xl">
                <OrderHistory
                  token={token}
                  orders={content.orders}
                  taxed={taxed}
                  shownAbove={sentOrder.id}
                />
              </div>
            </>
          ) : (
            <>
              <OrderForm
                token={token}
                content={content}
                headingRef={headingRef}
                onSent={(order) =>
                  setSent({
                    id: order.order_id,
                    mailed: order.receipt_mailed,
                  })
                }
              />
              <OrderHistory
                token={token}
                orders={content.orders}
                taxed={taxed}
              />
            </>
          )}
        </div>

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
