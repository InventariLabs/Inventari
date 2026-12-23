import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Mail, Phone } from "lucide-react";

import { CardTitle } from "@/module-public-sdk";

import type { PageContent, PageOrder, PageSeller } from "../../api/publicOrder";
import { addsTax } from "../../lib/wanted";
import { OrderForm, type Unsent } from "./OrderForm";
import { OrderHistory } from "./OrderHistory";
import { SentView } from "./SentView";

/**
 * The page behind a working link: the orders that wait, the form, then what
 * became of the others.
 */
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
  const [sent, setSent] = useState<{
    id: string;
    mailed: boolean;
    replaced?: string;
  } | null>(null);
  // The order being changed; a new `version` opens the form afresh.
  const [form, setForm] = useState<{
    version: number;
    replaces: PageOrder | null;
  }>({ version: 0, replaces: null });
  const unsent = useRef<Unsent>({ draft: null, adopt: null });
  const openForm = (replaces: PageOrder | null) => {
    setSent(null);
    setForm(({ version }) => ({ version: version + 1, replaces }));
  };
  // An order stays on top once it waited there, so that what was pressed, and
  // why it was refused, does not move to the foot of the page.
  const [onTop, setOnTop] = useState<ReadonlySet<string>>(new Set());
  const arrived = content.orders.filter(
    (order) => order.state === "waiting" && !onTop.has(order.id),
  );
  if (arrived.length) {
    setOnTop(new Set([...onTop, ...arrived.map((order) => order.id)]));
  }
  const top = content.orders.filter((order) => onTop.has(order.id));
  const others = content.orders.filter((order) => !onTop.has(order.id));
  const sentOrder = content.orders.find((order) => order.id === sent?.id);
  const sentShown = Boolean(sent && sentOrder);
  const taxed = addsTax(content.products);
  const topRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousView = useRef<boolean | null>(null);
  const changingRef = useRef<HTMLHeadingElement>(null);
  const previousForm = useRef(form.version);

  // The page stays where the last view was scrolled, so a new view would open
  // at its bottom. Bring its top back and put the reader on its heading.
  useEffect(() => {
    if (previousView.current !== null && previousView.current !== sentShown) {
      topRef.current?.scrollIntoView?.({ block: "start" });
      headingRef.current?.focus({ preventScroll: true });
    }
    previousView.current = sentShown;
  }, [sentShown]);

  // A change starts below the orders, and dropping it takes its card away:
  // bring the reader to where the page went on. Runs after the effect above,
  // so a change begun from the sent view ends on the change.
  useEffect(() => {
    if (previousForm.current === form.version) return;
    previousForm.current = form.version;
    const heading = form.replaces ? changingRef.current : headingRef.current;
    (form.replaces ? heading : topRef.current)?.scrollIntoView?.({
      block: "start",
    });
    heading?.focus({ preventScroll: true });
  }, [form]);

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
                replaced={sent.replaced}
                headingRef={headingRef}
                onChange={openForm}
                onAnother={() => {
                  setSent(null);
                  setOnTop(new Set());
                }}
              />
              <div className="mx-auto w-full max-w-2xl">
                <OrderHistory
                  token={token}
                  seller={seller.name}
                  orders={content.orders}
                  taxed={taxed}
                  shownAbove={sentOrder.id}
                  onChange={openForm}
                />
              </div>
            </>
          ) : (
            <>
              <OrderHistory
                token={token}
                seller={seller.name}
                orders={top}
                taxed={taxed}
                onChange={openForm}
                changing={form.replaces?.id}
              />
              <OrderForm
                key={form.version}
                token={token}
                content={content}
                headingRef={headingRef}
                changingRef={changingRef}
                replaces={form.replaces}
                unsent={unsent}
                onKeep={() => openForm(null)}
                onSeparate={() =>
                  setForm((current) => ({ ...current, replaces: null }))
                }
                onSent={(order) => {
                  setSent({
                    id: order.order_id,
                    mailed: order.receipt_mailed,
                    replaced: form.replaces?.number,
                  });
                  setForm((current) => ({ ...current, replaces: null }));
                }}
              />
              <OrderHistory
                token={token}
                seller={seller.name}
                orders={others}
                taxed={taxed}
                title={top.length ? t("orders.other") : undefined}
                onChange={openForm}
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
