import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useNavLeaveGuard } from "@/module-sdk";
import {
  useApprovalWorkflowMissing,
  useConfirmDraftPurchaseOrder,
  type UnconfirmedPurchaseOrder,
} from "@/hooks/useOpenPurchaseOrders";

/** Draft and approval-waiting orders named in place of the waiting note. */
export default function UnconfirmedOrdersNotice({
  orders,
}: {
  orders: UnconfirmedPurchaseOrder[];
}) {
  const { t } = useTranslation("warehouse");
  const navigate = useNavigate();
  // Choosing the supplier already holds the sheet: leaving it asks first.
  const { guardNavigate, confirmDialogProps } = useNavLeaveGuard();
  // Where no workflow could take an order that needs approval, confirming is
  // refused; the order's own screen says what is missing.
  const workflowMissing = useApprovalWorkflowMissing();
  const canConfirm = useCanWrite("purchase_orders") && !workflowMissing;
  const confirmDraftOrder = useConfirmDraftPurchaseOrder();
  const [draftToConfirm, setDraftToConfirm] =
    useState<UnconfirmedPurchaseOrder | null>(null);

  return (
    <>
      <div
        role="status"
        className="space-y-2 rounded-lg bg-amber-50 px-4 py-3 text-sm text-on-warning"
      >
        {orders.map((order) => (
          <div
            key={order.id}
            className="flex flex-wrap items-center gap-x-3 gap-y-2"
          >
            <p>
              {order.status === "DRAFT"
                ? t("receive.unconfirmedOrders.draft", { number: order.number })
                : t("receive.unconfirmedOrders.pendingApproval", {
                    number: order.number,
                  })}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  guardNavigate(() => navigate(`/purchase-orders/${order.id}`))
                }
              >
                {t("receive.unconfirmedOrders.open", { number: order.number })}
              </Button>
              {order.status === "DRAFT" && canConfirm && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDraftToConfirm(order)}
                >
                  {t("receive.unconfirmedOrders.confirm", {
                    number: order.number,
                  })}
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
      <ConfirmDialog {...confirmDialogProps} />
      {draftToConfirm && (
        <ConfirmDialog
          open
          title={t("receive.unconfirmedOrders.confirmTitle", {
            number: draftToConfirm.number,
          })}
          message={t("receive.unconfirmedOrders.confirmMessage")}
          errorFallback={t("receive.unconfirmedOrders.confirmFailed")}
          onConfirm={async () => {
            const confirmed = await confirmDraftOrder.mutateAsync(
              draftToConfirm.id,
            );
            toast.success(
              confirmed.status === "PENDING_APPROVAL"
                ? t("receive.unconfirmedOrders.sentForApproval", {
                    number: draftToConfirm.number,
                  })
                : t("receive.unconfirmedOrders.confirmed", {
                    number: draftToConfirm.number,
                  }),
            );
            setDraftToConfirm(null);
          }}
          onCancel={() => setDraftToConfirm(null)}
        />
      )}
    </>
  );
}
