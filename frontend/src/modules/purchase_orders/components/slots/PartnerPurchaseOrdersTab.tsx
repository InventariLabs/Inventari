import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRight, Receipt } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryResult } from "@/components/ui/QueryResult";
import type { SlotDataMap } from "@/lib/moduleRegistry";
import { PurchaseOrderList } from "@/modules/purchase_orders/components/PurchaseOrderList";
import { usePurchaseOrders } from "@/modules/purchase_orders/hooks/usePurchaseOrders";

/** The most recent orders the tab shows; the list holds the rest. */
const RECENT = 10;

const nothing = () => {};

/**
 * The partner page's Purchases tab: the latest purchase orders placed with
 * the partner, each opening its own page, and the way to all of them in the
 * purchase-order list, where they are filtered and acted on. The rows here
 * are read-only for that reason.
 */
export default function PartnerPurchaseOrdersTab({
  data: { partner },
}: {
  data: SlotDataMap["partner_tab"];
}) {
  const { t } = useTranslation("purchase_orders");
  const navigate = useNavigate();
  const query = usePurchaseOrders({ partner_id: partner.id, limit: RECENT });
  const all = `/purchase-orders?partner_id=${partner.id}`;

  return (
    <QueryResult query={query}>
      {(page) =>
        page.items.length === 0 ? (
          <EmptyState
            icon={Receipt}
            title={t("partnerTab.emptyTitle")}
            description={t("partnerTab.emptyDescription")}
          />
        ) : (
          <div className="space-y-3">
            <PurchaseOrderList
              purchaseOrders={page.items}
              canWrite={false}
              canManage={false}
              onView={(po) => navigate(`/purchase-orders/${po.id}`)}
              onEdit={nothing}
              onConfirm={nothing}
              onCancel={nothing}
            />
            <div className="flex justify-end">
              <Button
                variant="outline"
                rightIcon={<ArrowRight size={16} />}
                onClick={() => navigate(all)}
              >
                {t("partnerTab.showAll")}
              </Button>
            </div>
          </div>
        )
      }
    </QueryResult>
  );
}
