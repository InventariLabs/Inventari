import { useTranslation } from "react-i18next";

import { Card } from "@/module-public-sdk";

import { usePublicMoney, type Estimate } from "../../lib/customerPage";

function Row({
  label,
  hint,
  value,
  strong,
}: {
  label: string;
  hint: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className={strong ? "font-semibold" : undefined}>
      <div className="flex justify-between gap-3">
        <span>{label}</span>
        <span className="whitespace-nowrap tabular-nums">{value}</span>
      </div>
      <p className="m-0 text-xs font-normal text-on-muted">{hint}</p>
    </div>
  );
}

/** The estimate and the deposit, as the organization's own price list gives them. */
export function CostSummary({
  estimate,
  delivery,
}: {
  estimate: Estimate;
  delivery?: boolean;
}) {
  const { t } = useTranslation("rentals");
  const money = usePublicMoney(estimate.currency);
  if (estimate.total == null && !delivery) return null;
  return (
    <Card className="flex flex-col gap-3 p-4 text-sm text-on">
      {estimate.total == null ? null : (
        <Row
          strong
          label={t("catalogue.rental")}
          hint={t("catalogue.estimateHint", { count: estimate.days })}
          value={money(estimate.total)}
        />
      )}
      {estimate.partly_priced ? (
        <p className="m-0 text-on-muted">{t("catalogue.partlyPriced")}</p>
      ) : null}
      {Number(estimate.deposit) > 0 ? (
        <Row
          label={t("catalogue.deposit")}
          hint={t("catalogue.depositHint")}
          value={money(estimate.deposit ?? 0)}
        />
      ) : null}
      {delivery ? (
        <Row
          label={t("catalogue.delivery")}
          hint={t("catalogue.deliveryHint")}
          value="—"
        />
      ) : null}
    </Card>
  );
}
