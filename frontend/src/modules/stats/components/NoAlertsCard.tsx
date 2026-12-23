import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/Card";
import { CardLink } from "@/module-sdk";

interface NoAlertsCardProps {
  /** Records on the shelves; with none there is nothing to be well. */
  totalItems: number;
  /** Products at or below their threshold, which raise no alert. */
  lowStockCount: number;
}

/**
 * What the analytics tab says when there is no alert. The alerts leave low
 * stock out, so a short product is named before the stock is called good.
 */
export default function NoAlertsCard({
  totalItems,
  lowStockCount,
}: NoAlertsCardProps) {
  const { t } = useTranslation(["stats", "common"]);
  return (
    <Card className="p-8 text-center border-border">
      {lowStockCount > 0 ? (
        <>
          <CardLink to="/inventory/items?filter=low-stock">
            {t("common:dashboard.attention.lowProducts", {
              count: lowStockCount,
            })}
          </CardLink>
          <p className="mt-1 text-sm text-on-secondary">
            {t("stats:analytics.alerts.noOtherAlerts")}
          </p>
        </>
      ) : (
        <p className="text-on-secondary font-medium">
          {totalItems > 0
            ? t("stats:analytics.alerts.noAlerts")
            : t("stats:analytics.alerts.noData")}
        </p>
      )}
    </Card>
  );
}
