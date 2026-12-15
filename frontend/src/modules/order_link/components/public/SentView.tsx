import { useTranslation } from "react-i18next";

import { Button, Card } from "@/module-public-sdk";

import type { PageOrder } from "../../api/publicOrder";
import { OrderLines, Withdraw } from "./OrderHistory";

/** What a customer reads right after sending: received, not yet confirmed. */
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
      <Card role="status" className="flex flex-col gap-2 p-4 text-sm">
        <h2 className="m-0 text-lg font-semibold text-on">
          {t("sent.title", { number: order.number })}
        </h2>
        <p className="m-0 text-on">
          {order.state === "withdrawn"
            ? t("sent.withdrawn")
            : t("sent.waiting", { seller })}
        </p>
        {order.state === "waiting" ? (
          <p className="m-0 text-on-secondary">{t("sent.nothingReserved")}</p>
        ) : null}
        {mailed ? (
          <p className="m-0 text-on-secondary">{t("sent.receiptMailed")}</p>
        ) : null}
      </Card>
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="m-0 text-base font-semibold">{t("sent.yourOrder")}</h2>
        <OrderLines order={order} />
        <Withdraw token={token} order={order} />
      </Card>
      <Button variant="outline" onClick={onAnother}>
        {t("sent.another")}
      </Button>
      <p className="m-0 text-center text-xs text-on-muted">
        {t("sent.limit", { count: waitingLimit })}
      </p>
    </div>
  );
}
