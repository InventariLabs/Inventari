import { PhoneList, TableOrCards } from "@/module-sdk";
import type { PurchaseOrderRow } from "@/modules/purchase_orders/types/purchase-orders";
import PurchaseOrderListItem from "./PurchaseOrderListItem";
import { PurchaseOrderTable } from "./PurchaseOrderTable";

interface Props {
  purchaseOrders: PurchaseOrderRow[];
  canWrite: boolean;
  canManage: boolean;
  onView: (po: PurchaseOrderRow) => void;
  onEdit: (po: PurchaseOrderRow) => void;
  onConfirm: (po: PurchaseOrderRow) => void;
  onCancel: (po: PurchaseOrderRow) => void;
  onClose: (po: PurchaseOrderRow) => void;
}

/** A table from `md` up, framed rows on a phone (§14.1). */
export function PurchaseOrderList(props: Props) {
  const {
    purchaseOrders,
    onEdit,
    onConfirm,
    onCancel,
    onClose,
    canWrite,
    canManage,
  } = props;
  return (
    <TableOrCards
      table={<PurchaseOrderTable {...props} />}
      cards={
        <PhoneList>
          {purchaseOrders.map((po) => (
            <PurchaseOrderListItem
              key={po.id}
              purchaseOrder={po}
              canWrite={canWrite}
              canManage={canManage}
              onEdit={() => onEdit(po)}
              onConfirm={() => onConfirm(po)}
              onCancel={() => onCancel(po)}
              onClose={() => onClose(po)}
            />
          ))}
        </PhoneList>
      }
    />
  );
}
