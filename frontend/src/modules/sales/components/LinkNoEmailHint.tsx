import { useTranslation } from "react-i18next";
import { Info } from "lucide-react";

import { Card } from "@/module-sdk";

import type { Order } from "../api/sales";

/**
 * How to reach a link customer no mail can reach: they have no e-mail address,
 * or there is no mail server to send through.
 */
export function LinkNoEmailHint({ order }: { order: Order }) {
  const { t } = useTranslation("sales");
  if (order.origin !== "link" || order.mails_customer) return null;
  const phone = order.partner_phone?.trim();
  const hasAddress = Boolean(order.partner_email);
  return (
    <Card
      role="note"
      className="flex items-start gap-3 bg-surface-raised p-4 text-sm text-on"
    >
      <Info
        size={18}
        aria-hidden="true"
        className="mt-0.5 shrink-0 text-on-warning"
      />
      <p className="m-0">
        {hasAddress
          ? phone
            ? t("detail.linkNoMailPhone", { phone })
            : t("detail.linkNoMail")
          : phone
            ? t("detail.linkNoEmailPhone", { phone })
            : t("detail.linkNoEmail")}
      </p>
    </Card>
  );
}
