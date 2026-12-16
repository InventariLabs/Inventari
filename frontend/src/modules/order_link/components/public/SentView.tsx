import { useTranslation } from "react-i18next";
import { CircleCheck } from "lucide-react";

import { Button, Card } from "@/module-public-sdk";

import type { PageOrder } from "../../api/publicOrder";
import { OrderLines, STATES, Withdraw } from "./OrderHistory";

/** What a customer reads right after sending, following the order's state. */
export function SentView({
  token,
  seller,
  order,
  mailed,
  waitingLimit,
  onAnother,
}: {
  token: string;
  seller: string;
  order: PageOrder;
  mailed: boolean;
  waitingLimit: number;
  onAnother: () => void;
}) {
  const { t } = useTranslation("order_link");

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <Card
        role="status"
        className="flex gap-3 bg-primary-50 dark:bg-primary-900/30 p-4 text-sm"
      >
        <CircleCheck
          size={28}
          aria-hidden
          className="shrink-0 text-primary-700"
        />
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="m-0 text-base font-semibold text-on">
            {t("sent.title", { number: order.number })}
          </h2>
          <p className="m-0 text-on">
            {order.state === "waiting"
              ? t("sent.waiting", { seller })
              : order.state === "withdrawn"
                ? t("sent.withdrawn")
                : t(STATES[order.state])}
          </p>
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
        <Withdraw token={token} order={order} />
      </Card>
      <Button onClick={onAnother}>{t("sent.another")}</Button>
      <p className="m-0 text-center text-xs text-on-muted">
        {t("sent.limit", { count: waitingLimit })}
      </p>
    </div>
  );
}
