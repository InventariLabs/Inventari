import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRightLeft,
  Hammer,
  ShoppingCart,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import type { ReorderRule, ReplenishmentAlert } from "../api/reorder-rules";
import { useCreateReplenishmentDraftPos } from "../hooks/useReorderRules";

interface ReorderAlertsCardProps {
  alerts: ReplenishmentAlert[];
  locationName: (id: string) => string;
  canWrite?: boolean;
  /** The rules the alerts come from — they tell which supplier is the rule's own. */
  rules?: ReorderRule[];
}

export function ReorderAlertsCard({
  alerts,
  locationName,
  canWrite = false,
  rules = [],
}: ReorderAlertsCardProps) {
  const { t } = useTranslation("purchase_orders");
  const navigate = useNavigate();
  const draftMutation = useCreateReplenishmentDraftPos();

  // Only an alert with a supplier (the rule's or the price list's) can become an
  // order line; the API reports the rest back.
  const actionableIds = alerts
    .filter((alert) => alert.preferred_partner_id)
    .map((alert) => alert.reorder_rule_id);

  const handleCreateDrafts = () => {
    draftMutation.mutate(actionableIds, {
      onSuccess: (result) => {
        if (result.created.length > 0) {
          toast.success(
            t("reorderRules.draftPosCreated", { count: result.created.length }),
          );
        }
        if (result.skipped.length > 0) {
          toast.info(
            t("reorderRules.draftPosSkipped", { count: result.skipped.length }),
          );
        }
      },
    });
  };

  return (
    <Card className="border-amber-300">
      <CardContent className="p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-amber-700">
            <AlertTriangle size={16} />
            <h2 className="text-sm font-medium">
              {t("reorderRules.alertsTitle", { count: alerts.length })}
            </h2>
          </div>
          {canWrite && actionableIds.length > 0 && (
            <Button
              size="sm"
              leftIcon={<ShoppingCart size={16} />}
              onClick={handleCreateDrafts}
              isLoading={draftMutation.isPending}
            >
              {t("reorderRules.createDraftPos")}
            </Button>
          )}
        </div>
        <ul className="space-y-1 text-sm">
          {alerts.map((alert) => {
            const rule = rules.find((r) => r.id === alert.reorder_rule_id);
            const amount = (quantity: number) =>
              formatQuantityLocalized(t, quantity, rule?.uom_symbol);
            return (
              <li
                key={alert.reorder_rule_id}
                className="flex flex-wrap items-center gap-x-2 text-on-secondary"
              >
                <span className="font-medium text-on">
                  {alert.product_name}
                </span>
                {alert.sku && (
                  <span className="text-xs text-on-muted">{alert.sku}</span>
                )}
                <span>
                  {/* The alert fires under the higher of the two, so name that one. */}
                  {alert.safety_stock > alert.min_quantity
                    ? t("reorderRules.alertStockSafety", {
                        available: amount(alert.available_quantity),
                        threshold: amount(alert.safety_stock),
                      })
                    : t("reorderRules.alertStock", {
                        available: amount(alert.available_quantity),
                        min: amount(alert.min_quantity),
                      })}
                </span>
                <span className="text-xs text-on-muted">
                  {t("reorderRules.alertLocation", {
                    location: locationName(alert.location_id),
                  })}
                </span>
                {alert.reserve_available_quantity > 0 && (
                  <span className="text-xs text-on-secondary">
                    {t("reorderRules.reserveHolds", {
                      quantity: amount(alert.reserve_available_quantity),
                    })}
                  </span>
                )}
                <ShortageCoverage alert={alert} amount={amount} />
                {alert.proposed_move_quantity > 0 && canWrite && (
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={<ArrowRightLeft size={14} />}
                    onClick={() =>
                      navigate(
                        `/warehouse/todo?replenish=${alert.reorder_rule_id}`,
                      )
                    }
                  >
                    {t("reorderRules.replenish")}
                  </Button>
                )}
                {alert.make_instead ? (
                  <MakeInsteadAction alert={alert} canWrite={canWrite} />
                ) : // Ordered in full, there is no supplier left to propose:
                // the cheapest offer for no quantity need not be the one the
                // order went to.
                alert.on_its_way_quantity > 0 &&
                  alert.remaining_to_buy ===
                    0 ? null : alert.preferred_partner_name ? (
                  <span className="text-xs text-on-muted">
                    {/* Says the supplier came from the price list, since the rule
                    shows none. */}
                    {rule && !rule.preferred_partner_id
                      ? t("reorderRules.alertSupplierPriceList", {
                          supplier: alert.preferred_partner_name,
                        })
                      : t("reorderRules.alertSupplier", {
                          supplier: alert.preferred_partner_name,
                        })}
                  </span>
                ) : (
                  <Badge variant="warning">
                    {t("reorderRules.noSupplier")}
                  </Badge>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

/**
 * What is on its way (ordered, or planned production) is not proposed again, so
 * show how much, apart from what stands on orders still to be confirmed; a
 * shortage it covers whole is not "covered by reserve".
 */
function ShortageCoverage({
  alert,
  amount,
}: {
  alert: ReplenishmentAlert;
  amount: (quantity: number) => string;
}) {
  const { t } = useTranslation("purchase_orders");
  const onItsWay = alert.on_its_way_quantity;
  const unconfirmed = alert.unconfirmed_quantity;
  const certain = onItsWay - unconfirmed;
  const coming = { quantity: amount(certain) };
  const remaining = alert.remaining_to_buy;
  let toBuy: string | null = null;
  if (!alert.make_instead && remaining != null) {
    if (remaining > 0) {
      toBuy = t("reorderRules.remainingToBuy", {
        quantity: amount(remaining),
      });
    } else if (onItsWay <= 0) {
      toBuy = t("reorderRules.coveredByReserve");
    }
  }
  return (
    <>
      {certain > 0 && (
        <span className="text-xs text-on-secondary">
          {alert.make_instead
            ? t("reorderRules.alreadyPlanned", coming)
            : t("reorderRules.alreadyOrdered", coming)}
        </span>
      )}
      {unconfirmed > 0 && (
        <span className="text-xs text-on-secondary">
          {t("reorderRules.onUnconfirmedOrders", {
            quantity: amount(unconfirmed),
          })}
        </span>
      )}
      {toBuy && <span className="text-xs text-on-secondary">{toBuy}</span>}
    </>
  );
}

/**
 * A product made in house is produced, not bought; those who may plan runs get a
 * link to production with the shortage.
 */
function MakeInsteadAction({
  alert,
  canWrite,
}: {
  alert: ReplenishmentAlert;
  canWrite: boolean;
}) {
  const { t } = useTranslation("purchase_orders");
  const navigate = useNavigate();
  const quantity = alert.remaining_to_buy ?? alert.suggested_reorder_quantity;
  return (
    <>
      <Badge variant="info">{t("reorderRules.madeHere")}</Badge>
      {canWrite && quantity > 0 && (
        <Button
          size="sm"
          variant="outline"
          leftIcon={<Hammer size={14} />}
          onClick={() =>
            navigate(
              `/maker/production?plan=${alert.product_template_id}` +
                `&quantity=${quantity}`,
            )
          }
        >
          {t("reorderRules.planRun")}
        </Button>
      )}
    </>
  );
}
