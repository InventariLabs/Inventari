import { useHasPermission } from "@/module-sdk";

import type { Order, OrderLine } from "../api/sales";
import { useOrderFromSupplier } from "./useSales";

/** Orders what a line still needs from a supplier, for whoever may buy. */
export function useSupplierOrder(order: Order, line: OrderLine) {
  const buy = useOrderFromSupplier();
  const mayBuy = useHasPermission("purchase_orders:write");
  return {
    offered: Boolean(order.can_order_from_supplier) && mayBuy,
    isPending: buy.isPending,
    place: (onSuccess?: () => void) =>
      buy.mutate(
        { id: order.id, lineId: line.id, version: order.version },
        { onSuccess },
      ),
  };
}
