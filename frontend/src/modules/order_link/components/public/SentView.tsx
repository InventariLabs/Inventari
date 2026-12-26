import type { Ref } from "react";
import { useTranslation } from "react-i18next";
import { CircleCheck, CircleX } from "lucide-react";

import { Button, Card, cn } from "@/module-public-sdk";

import type { PageOrder } from "../../api/publicOrder";
import { OrderLines, WaitingActions } from "./OrderHistory";

const TITLES: Record<PageOrder["state"], string> = {
  waiting: "sent.title",
  confirmed: "sent.confirmedTitle",
  partly_shipped: "sent.partlyShippedTitle",
  shipped: "sent.shippedTitle",
  closed: "sent.closedTitle",
  refused: "sent.refusedTitle",
  withdrawn: "sent.withdrawn",
  cancelled: "sent.cancelledTitle",
};

const ACCEPTED: ReadonlySet<PageOrder["state"]> = new Set([
  "waiting",
  "confirmed",
  "partly_shipped",
  "shipped",
  "closed",
]);

/** What a customer reads right after sending, following the order's state. */
export function SentView({
  token,
  seller,
  order,
  mailed,
  replaced,
  onChange,
  onAnother,
  headingRef,
}: {
  token: string;
  seller: string;
  order: PageOrder;
  mailed: boolean;
  /** The number of the order this one took the place of. */
  replaced?: string;
  onChange?: (order: PageOrder) => void;
  onAnother: () => void;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const { t } = useTranslation("order_link");
  const accepted = ACCEPTED.has(order.state);
  const Icon = accepted ? CircleCheck : CircleX;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <Card
        role="status"
        className={cn(
          "flex gap-3 p-4 text-sm",
          accepted
            ? "bg-primary-50 dark:bg-primary-900/30"
            : "bg-surface-raised",
        )}
      >
        <Icon
          size={28}
          aria-hidden
          className={cn(
            "shrink-0",
            accepted
              ? "text-primary-700"
              : order.state === "refused"
                ? "text-on-danger"
                : "text-on-secondary",
          )}
        />
        <div className="flex min-w-0 flex-col gap-2">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="m-0 text-base font-semibold text-on"
          >
            {t(TITLES[order.state], { number: order.number })}
          </h2>
          {replaced ? (
            <p className="m-0 text-on">
              {t("sent.replaces", { number: replaced })}
            </p>
          ) : null}
          {order.state === "waiting" ? (
            <p className="m-0 text-on">
              {mailed
                ? t("sent.waiting", { seller })
                : t("sent.waitingNoEmail", { seller })}
            </p>
          ) : null}
          {order.state === "waiting" ? (
            <p className="m-0 text-xs text-on-secondary">
              {t("sent.nothingReserved")}
            </p>
          ) : null}
          {mailed ? (
            <p className="m-0 text-xs text-on-secondary">
              {t("sent.receiptMailed")}
            </p>
          ) : null}
        </div>
      </Card>
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="m-0 text-base font-semibold">{t("sent.yourOrder")}</h2>
        <OrderLines order={order} />
        <WaitingActions token={token} order={order} onChange={onChange} />
      </Card>
      <Button onClick={onAnother}>{t("sent.another")}</Button>
    </div>
  );
}
