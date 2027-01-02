import { useMemo } from "react";
import { api, getEveryPage } from "@/lib/api/client";
import { invalidation } from "@/lib/api/invalidation";
import { useAppMutation } from "@/lib/api/mutationFactory";
import { queryKeys } from "@/hooks/queries/keys";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";
import type { components } from "@/types/api-generated";

type PurchaseOrder = components["schemas"]["PurchaseOrderSchema"];
type PurchaseOrderListResponse =
  components["schemas"]["PurchaseOrderListResponse"];

/** One outstanding line of a supplier's confirmed order. */
export interface OpenPurchaseOrderLine {
  poId: string;
  poNumber: string;
  poCurrency: string | null;
  poLineId: string;
  productTemplateId: string | null;
  name: string;
  /** What the supplier still owes, in the line's own unit. */
  outstanding: string;
  /** What was ordered, for the "ordered / received" pair on the screen. */
  ordered: string;
  uomId: string | null;
  uomSymbol: string | null;
  unitPrice: string | null;
  taxRate: string | null;
}

/** One confirmed order that still owes goods, with what it still owes. */
export interface OpenPurchaseOrder {
  id: string;
  number: string;
  currency: string | null;
  createdAt: string;
  lines: OpenPurchaseOrderLine[];
}

/** A supplier's order that is not open for receiving yet. */
type UnconfirmedOrderStatus = "DRAFT" | "PENDING_APPROVAL";

/** A draft order, or one still waiting for approval, named by its number. */
export interface UnconfirmedPurchaseOrder {
  id: string;
  number: string;
  status: UnconfirmedOrderStatus;
}

/**
 * The supplier's expected deliveries, which the receive screen loads lines from.
 * Read over the purchase-orders public HTTP contract (the warehouse module must
 * not import that module) and skipped when it is off. Shows what the order still
 * owes: completed receipts have moved `quantity_received`, open ones not, and the
 * posting's over-receipt guard refuses a second delivery. Drafts and orders
 * awaiting approval fill nothing but are named so they do not look lost.
 */
export function useOpenPurchaseOrders(partnerId: string | null) {
  const confirmed = useSupplierOrders(partnerId, "CONFIRMED", true);
  const drafts = useSupplierOrders(partnerId, "DRAFT", false);
  const waiting = useSupplierOrders(partnerId, "PENDING_APPROVAL", false);

  const orders = useMemo(
    () => openPurchaseOrders(confirmed.data?.items ?? []),
    [confirmed.data],
  );
  const unconfirmedOrders = useMemo(
    () =>
      unconfirmedPurchaseOrders([
        ...(drafts.data?.items ?? []),
        ...(waiting.data?.items ?? []),
      ]),
    [drafts.data, waiting.data],
  );

  return {
    ...confirmed,
    // Loading flags follow the confirmed read only, which alone fills the sheet;
    // a slow draft read must not hold it back.
    unconfirmedLoading: drafts.isLoading || waiting.isLoading,
    isError: confirmed.isError || drafts.isError || waiting.isError,
    error: confirmed.error ?? drafts.error ?? waiting.error ?? null,
    refetch: () =>
      Promise.all([
        confirmed.refetch(),
        drafts.refetch(),
        waiting.refetch(),
      ]).then(() => undefined),
    orders,
    unconfirmedOrders,
  };
}

function useSupplierOrders(
  partnerId: string | null,
  status: "CONFIRMED" | UnconfirmedOrderStatus,
  withLines: boolean,
) {
  const params = {
    partner_id: partnerId,
    status,
    limit: 50,
    ...(withLines ? { with_lines: true } : {}),
  };
  return useModuleQuery<PurchaseOrderListResponse>("purchase_orders", {
    queryKey: queryKeys.purchaseOrders.list(params),
    queryFn: async () => {
      const response = await api.get<PurchaseOrderListResponse>(
        "/purchase-orders",
        { params },
      );
      return response.data;
    },
    extraEnabled: Boolean(partnerId),
    // Naming the supplier asks again: what a delivery already took off the
    // order moved it since the cache last read it.
    staleTime: 0,
  });
}

function unconfirmedPurchaseOrders(
  items: PurchaseOrder[],
): UnconfirmedPurchaseOrder[] {
  const rows: Array<UnconfirmedPurchaseOrder & { createdAt: string }> = [];
  for (const order of items) {
    if (order.status !== "DRAFT" && order.status !== "PENDING_APPROVAL")
      continue;
    rows.push({
      id: order.id,
      number: order.number,
      status: order.status,
      createdAt: order.created_at,
    });
  }
  rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return rows.map(({ id, number, status }) => ({ id, number, status }));
}

/**
 * Whether confirming this draft would be refused for lack of an approval
 * workflow. Only an order needing approval can be; the receive screen leaves it
 * to the order screen then, and also until the server has answered. Public HTTP
 * contracts, keys shared with the purchase-orders screens. `null` asks nothing.
 */
export function useDraftConfirmRefused(poId: string | null): boolean {
  const { data: workflow } = useModuleQuery<
    components["schemas"]["WorkflowConfigured"]
  >("approvals", {
    queryKey: queryKeys.approvals.workflowConfigured("purchase_order"),
    queryFn: async () => {
      const response = await api.get<
        components["schemas"]["WorkflowConfigured"]
      >("/approvals/workflows/configured", {
        params: { target_type: "purchase_order" },
      });
      return response.data;
    },
    extraEnabled: poId !== null,
  });
  const workflowMissing = poId !== null && workflow?.configured === false;
  const { data: requirement } = useModuleQuery<
    components["schemas"]["PurchaseOrderApprovalRequirement"]
  >("approvals", {
    queryKey: queryKeys.purchaseOrders.approvalRequirement(poId ?? ""),
    queryFn: async () => {
      const response = await api.get<
        components["schemas"]["PurchaseOrderApprovalRequirement"]
      >(`/purchase-orders/${poId}/approval-requirement`);
      return response.data;
    },
    extraEnabled: workflowMissing,
    staleTime: 15_000,
  });
  return workflowMissing && requirement?.approval_required !== false;
}

/** Confirming a supplier's draft order through the purchase-orders contract. */
export function useConfirmDraftPurchaseOrder() {
  return useAppMutation<PurchaseOrder, string>(
    async (id) => {
      const response = await api.post<PurchaseOrder>(
        `/purchase-orders/${id}/confirm`,
      );
      return response.data;
    },
    (queryClient, _updated, id) => {
      invalidation.purchaseOrders(queryClient, id);
      invalidation.approvals(queryClient);
    },
  );
}

/** A quantity with the arithmetic noise of two decimal strings removed. */
function quantity(value: number): string {
  return String(Math.round(value * 1e6) / 1e6);
}

function outstandingLines(order: PurchaseOrder): OpenPurchaseOrderLine[] {
  const lines: OpenPurchaseOrderLine[] = [];
  for (const line of order.lines) {
    const outstanding =
      Number(line.quantity_ordered) - Number(line.quantity_received);
    if (!(outstanding > 0)) continue;
    lines.push({
      poId: order.id,
      poNumber: order.number,
      poCurrency: order.currency ?? null,
      poLineId: line.id,
      productTemplateId: line.product_template_id,
      name: line.name,
      outstanding: quantity(outstanding),
      ordered: quantity(Number(line.quantity_ordered)),
      uomId: line.uom_id,
      uomSymbol: line.uom_symbol ?? null,
      unitPrice: line.unit_price,
      taxRate: line.tax_rate,
    });
  }
  return lines;
}

/** The orders that still owe goods, oldest delivery first. */
export function openPurchaseOrders(
  items: PurchaseOrder[],
): OpenPurchaseOrder[] {
  const open: OpenPurchaseOrder[] = [];
  for (const order of items) {
    const lines = outstandingLines(order);
    if (lines.length === 0) continue;
    open.push({
      id: order.id,
      number: order.number,
      currency: order.currency ?? null,
      createdAt: order.created_at,
      lines,
    });
  }
  // The oldest delivery first: that is the one standing at the door.
  open.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return open;
}

/**
 * The order's supplier: the receive screen loads lines by supplier, while links
 * to it name the order. Same key as the order screen.
 */
export function useOrderSupplier(orderId: string | null) {
  const query = useModuleQuery<PurchaseOrder>("purchase_orders", {
    queryKey: queryKeys.purchaseOrders.detail(orderId ?? ""),
    queryFn: async () => {
      const response = await api.get<PurchaseOrder>(
        `/purchase-orders/${orderId}`,
      );
      return response.data;
    },
    extraEnabled: Boolean(orderId),
  });
  return { ...query, partnerId: query.data?.partner_id ?? null };
}

type LinkedReceipt = components["schemas"]["LinkedReceiptSchema"];

/** States in which a receipt still expects goods it has not brought. */
const OPEN_RECEIPT_STATUSES = new Set([
  "DRAFT",
  "CONFIRMED",
  "PENDING_APPROVAL",
]);

/**
 * The order's unposted receipts (draft, confirmed, awaiting approval) holding
 * goods it still owes (`holds_owed_goods`, from the server). They speak for part
 * of what is owed, so the receive screen names them instead of letting the
 * posting refuse. Public HTTP contract.
 */
export function useOrderOpenReceipts(orderId: string | null) {
  const { data, error, isError, isLoading, refetch } = useModuleQuery<
    LinkedReceipt[]
  >("purchase_orders", {
    queryKey: queryKeys.purchaseOrders.linkedReceipts(orderId ?? ""),
    queryFn: () =>
      getEveryPage<LinkedReceipt>(
        `/purchase-orders/${orderId}/linked-receipts`,
      ),
    extraEnabled: Boolean(orderId),
  });
  const receipts = useMemo(
    () =>
      (data ?? []).filter(
        (receipt) =>
          OPEN_RECEIPT_STATUSES.has(receipt.status) && receipt.holds_owed_goods,
      ),
    [data],
  );
  // A failed read is not "no open receipts": the caller says it could not
  // look, rather than staying silent as if there were none.
  return { receipts, error, isError, isLoading, refetch };
}
