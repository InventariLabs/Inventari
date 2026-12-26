import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { buttonVariants, useHasPermission } from "@/module-sdk";

import type { PartnerLink } from "../api/orderLink";

/** Warns that the customer's page offers nothing, and leads to the prices. */
export function NothingToOrder({ shown }: { shown: PartnerLink | undefined }) {
  const { t } = useTranslation("order_link");
  const readsPrices = useHasPermission("sales:read");
  if (!shown?.partner_active || !shown.offer_empty) return null;

  return (
    <div
      role="status"
      className="flex flex-col items-start gap-2 rounded-lg bg-amber-100 p-3 text-sm text-on-warning"
    >
      <p className="m-0">{t("tab.nothingToOrder")}</p>
      {readsPrices ? (
        <Link
          to="/sales/prices"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          {t("tab.setPrices")}
        </Link>
      ) : null}
    </div>
  );
}
