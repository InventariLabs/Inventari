import { useTranslation } from "react-i18next";

import { LineRow } from "@/module-sdk";

import type { Order } from "../api/sales";
import { useMoney } from "../lib/money";

/** What an order's lines come to on a phone: the total, its net and its tax. */
export function OrderTotalRow({ order }: { order: Order }) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const { total_net, total_tax, total_gross } = order.money;
  return (
    <LineRow
      testId="order-total"
      name={t("detail.gross")}
      detail={
        <>
          <span className="block">
            {t("detail.net")}: {money(total_net, order.currency)}
          </span>
          <span className="block">
            {t("detail.tax")}: {money(total_tax, order.currency)}
          </span>
        </>
      }
      amount={money(total_gross, order.currency)}
    />
  );
}
