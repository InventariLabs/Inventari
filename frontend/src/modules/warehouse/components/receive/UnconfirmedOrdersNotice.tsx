import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useNavLeaveGuard } from "@/module-sdk";
import {
  useDraftConfirmRefused,
  useConfirmDraftPurchaseOrder,
  type UnconfirmedPurchaseOrder,
} from "@/hooks/useOpenPurchaseOrders";

/**
 * One order, with a sentence that names only what the row offers. A draft is
 * confirmed in place unless the reader may not, or the server would refuse it
 * for want of an approval workflow: the order's own screen says what is
 * missing then.
 */
function UnconfirmedOrderRow({
  order,
  onOpen,
  onConfirm,
}: {
  order: UnconfirmedPurchaseOrder;
  onOpen: (order: UnconfirmedPurchaseOrder) => void;
  onConfirm: (order: UnconfirmedPurchaseOrder) => void;
}) {
  const { t } = useTranslation("warehouse");
  const canWrite = useCanWrite("purchase_orders");
  const isDraft = order.status === "DRAFT";
  const mayConfirm = isDraft && canWrite;
  const refused = useDraftConfirmRefused(mayConfirm ? order.id : null);
  const confirmable = mayConfirm && !refused;
  const { number } = order;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <p>
        {!isDraft
          ? t("receive.unconfirmedOrders.pendingApproval", { number })
          : confirmable
            ? t("receive.unconfirmedOrders.draft", { number })
            : t("receive.unconfirmedOrders.draftNotConfirmable", { number })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => onOpen(order)}>
          {t("receive.unconfirmedOrders.open", { number })}
        </Button>
        {confirmable && (
          <Button variant="outline" size="sm" onClick={() => onConfirm(order)}>
            {t("receive.unconfirmedOrders.confirm", { number })}
          </Button>
        )}
      </div>
    </div>
  );
}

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
          <UnconfirmedOrderRow
            key={order.id}
            order={order}
            onOpen={({ id }) =>
              guardNavigate(() => navigate(`/purchase-orders/${id}`))
            }
            onConfirm={setDraftToConfirm}
          />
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
