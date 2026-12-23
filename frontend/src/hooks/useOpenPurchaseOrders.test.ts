import { act, renderHook, waitFor } from "@testing-library/react";
import { useIsFetching } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { server } from "@/test/mocks/server";
import { QueryWrapper } from "@/test/queryWrapper";
import type { components } from "@/types/api-generated";
import {
  openPurchaseOrders,
  useDraftConfirmRefused,
  useConfirmDraftPurchaseOrder,
  useOpenPurchaseOrders,
  useOrderOpenReceipts,
  useOrderSupplier,
} from "./useOpenPurchaseOrders";

const modules = vi.hoisted(() => ({ enabled: true }));

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({
    isModuleEnabled: () => modules.enabled,
    isLoading: false,
  }),
}));

type PurchaseOrder = components["schemas"]["PurchaseOrderSchema"];
type PurchaseOrderLine = components["schemas"]["PurchaseOrderLineSchema"];

function line(overrides: Partial<PurchaseOrderLine> = {}): PurchaseOrderLine {
  return {
    id: "line-1",
    purchase_order_id: "po-1",
    product_template_id: "tpl-1",
    name: "Jasmine Rice",
    quantity_ordered: "40",
    quantity_received: "0",
    unit_price: "6.20",
    uom_id: "uom-1",
    uom_symbol: "pcs",
    tax_rate: "23",
    line_number: 1,
    notes: null,
    ...overrides,
  };
}

function order(overrides: Partial<PurchaseOrder> = {}): PurchaseOrder {
  return {
    id: "po-1",
    organization_id: "org-1",
    number: "PO/2026/002",
    status: "CONFIRMED",
    partner_id: "partner-1",
    scheduled_date: null,
    notes: null,
    currency: "PLN",
    created_by: "user-1",
    confirmed_by: null,
    confirmed_at: null,
    cancelled_by: null,
    cancelled_at: null,
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "2026-10-01T00:00:00Z",
    lines: [line()],
    ...overrides,
  };
}

describe("openPurchaseOrders", () => {
  it("keeps only what the order still owes, with the count left", () => {
    const [open] = openPurchaseOrders([
      order({
        lines: [
          line({ quantity_received: "12" }),
          line({ id: "line-2", quantity_received: "40" }),
        ],
      }),
    ]);

    expect(open.lines).toHaveLength(1);
    expect(open.lines[0].outstanding).toBe("28");
    expect(open.lines[0].ordered).toBe("40");
  });

  it("leaves out an order with nothing left and puts the oldest first", () => {
    const result = openPurchaseOrders([
      order({
        id: "po-new",
        number: "PO/2026/003",
        created_at: "2026-10-05T00:00:00Z",
      }),
      order({
        id: "po-done",
        lines: [line({ quantity_received: "40" })],
      }),
      order({
        id: "po-old",
        number: "PO/2026/001",
        created_at: "2026-10-02T00:00:00Z",
      }),
    ]);

    expect(result.map((entry) => entry.number)).toEqual([
      "PO/2026/001",
      "PO/2026/003",
    ]);
  });
});

describe("useOpenPurchaseOrders", () => {
  it("asks for the supplier's confirmed orders with lines and returns what is still owed", async () => {
    modules.enabled = true;
    const seen: URLSearchParams[] = [];
    server.use(
      http.get("/api/v1/purchase-orders", ({ request }) => {
        const params = new URL(request.url).searchParams;
        seen.push(params);
        const items =
          params.get("status") === "CONFIRMED"
            ? [
                order({
                  id: "po-a",
                  lines: [line({ quantity_received: "15" })],
                }),
                order({
                  id: "po-b",
                  lines: [line({ quantity_received: "40" })],
                }),
              ]
            : [];
        return HttpResponse.json({ items, total: items.length });
      }),
    );

    const { result } = renderHook(() => useOpenPurchaseOrders("partner-1"), {
      wrapper: QueryWrapper,
    });

    await waitFor(() => expect(result.current.orders).toHaveLength(1));
    expect(result.current.orders[0].lines[0].outstanding).toBe("25");
    const confirmed = seen.find(
      (params) => params.get("status") === "CONFIRMED",
    );
    expect(confirmed?.get("partner_id")).toBe("partner-1");
    expect(confirmed?.get("with_lines")).toBe("true");
  });

  it("names the supplier's draft orders and orders waiting for approval", async () => {
    modules.enabled = true;
    const statuses: string[] = [];
    server.use(
      http.get("/api/v1/purchase-orders", ({ request }) => {
        const params = new URL(request.url).searchParams;
        const status = params.get("status") ?? "";
        statuses.push(status);
        const items =
          status === "DRAFT"
            ? [
                order({
                  id: "po-draft",
                  number: "PO/2026/004",
                  status: "DRAFT",
                  created_at: "2026-10-02T00:00:00Z",
                }),
              ]
            : status === "PENDING_APPROVAL"
              ? [
                  order({
                    id: "po-wait",
                    number: "PO/2026/005",
                    status: "PENDING_APPROVAL",
                    created_at: "2026-10-03T00:00:00Z",
                  }),
                ]
              : [];
        return HttpResponse.json({ items, total: items.length });
      }),
    );

    const { result } = renderHook(() => useOpenPurchaseOrders("partner-1"), {
      wrapper: QueryWrapper,
    });

    await waitFor(() =>
      expect(result.current.unconfirmedOrders).toHaveLength(2),
    );
    expect(result.current.orders).toEqual([]);
    expect(result.current.unconfirmedOrders).toEqual([
      { id: "po-draft", number: "PO/2026/004", status: "DRAFT" },
      { id: "po-wait", number: "PO/2026/005", status: "PENDING_APPROVAL" },
    ]);
    expect(statuses.sort()).toEqual(["CONFIRMED", "DRAFT", "PENDING_APPROVAL"]);
  });

  it("is done reading once the confirmed orders arrive, whatever the slower draft read does", async () => {
    modules.enabled = true;
    let releaseDrafts: () => void = () => {};
    const draftsHeld = new Promise<void>((resolve) => {
      releaseDrafts = resolve;
    });
    server.use(
      http.get("/api/v1/purchase-orders", async ({ request }) => {
        const status = new URL(request.url).searchParams.get("status");
        if (status === "DRAFT") await draftsHeld;
        const items = status === "CONFIRMED" ? [order()] : [];
        return HttpResponse.json({ items, total: items.length });
      }),
    );

    const { result } = renderHook(() => useOpenPurchaseOrders("partner-1"), {
      wrapper: QueryWrapper,
    });

    // The sheet is filled from the confirmed read alone: it must not wait on
    // the drafts, nor take its orders for lineless while they are read.
    await waitFor(() => expect(result.current.orders).toHaveLength(1));
    expect(result.current.isFetching).toBe(false);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.unconfirmedLoading).toBe(true);

    releaseDrafts();
    await waitFor(() => expect(result.current.unconfirmedLoading).toBe(false));
  });

  it("reports a failed order read from any of the three lists", async () => {
    modules.enabled = true;
    server.use(
      http.get("/api/v1/purchase-orders", ({ request }) => {
        const status = new URL(request.url).searchParams.get("status");
        if (status === "DRAFT") {
          return HttpResponse.json({ detail: "boom" }, { status: 500 });
        }
        return HttpResponse.json({ items: [], total: 0 });
      }),
    );

    const { result } = renderHook(() => useOpenPurchaseOrders("partner-1"), {
      wrapper: QueryWrapper,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeTruthy();
    expect(result.current.unconfirmedOrders).toEqual([]);
  });

  it("retries all three order reads together", async () => {
    modules.enabled = true;
    let calls = 0;
    server.use(
      http.get("/api/v1/purchase-orders", () => {
        calls += 1;
        return HttpResponse.json({ items: [], total: 0 });
      }),
    );

    const { result } = renderHook(() => useOpenPurchaseOrders("partner-1"), {
      wrapper: QueryWrapper,
    });

    await waitFor(() => expect(calls).toBe(3));
    calls = 0;
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(calls).toBe(3));
  });

  it("sends no request until a supplier is named", () => {
    modules.enabled = true;
    let calls = 0;
    server.use(
      http.get("/api/v1/purchase-orders", () => {
        calls += 1;
        return HttpResponse.json({ items: [], total: 0 });
      }),
    );

    const { result } = renderHook(() => useOpenPurchaseOrders(null), {
      wrapper: QueryWrapper,
    });

    expect(result.current.orders).toEqual([]);
    expect(result.current.fetchStatus).toBe("idle");
    expect(calls).toBe(0);
  });

  it("stays silent when the purchase-orders module is off", () => {
    modules.enabled = false;
    let calls = 0;
    server.use(
      http.get("/api/v1/purchase-orders", () => {
        calls += 1;
        return HttpResponse.json({ items: [], total: 0 });
      }),
    );

    const { result } = renderHook(() => useOpenPurchaseOrders("partner-1"), {
      wrapper: QueryWrapper,
    });

    expect(result.current.fetchStatus).toBe("idle");
    expect(calls).toBe(0);
    modules.enabled = true;
  });
});

describe("useDraftConfirmRefused", () => {
  let workflowAsked = 0;
  let requirementAsked = 0;
  function answer(configured: boolean, approvalRequired: boolean) {
    workflowAsked = 0;
    requirementAsked = 0;
    server.use(
      http.get("/api/v1/approvals/workflows/configured", ({ request }) => {
        workflowAsked += 1;
        expect(new URL(request.url).searchParams.get("target_type")).toBe(
          "purchase_order",
        );
        return HttpResponse.json({ configured });
      }),
      http.get("/api/v1/purchase-orders/po-1/approval-requirement", () => {
        requirementAsked += 1;
        return HttpResponse.json({
          approval_required: approvalRequired,
          approval_solvable: true,
        });
      }),
    );
  }
  const render = () =>
    renderHook(() => useDraftConfirmRefused("po-1"), {
      wrapper: QueryWrapper,
    });

  it("is true for a draft that needs approval where no workflow exists", async () => {
    modules.enabled = true;
    answer(false, true);
    const { result } = render();
    await waitFor(() => expect(result.current).toBe(true));
  });

  it("is false for a draft the rules exempt from approval, even with no workflow", async () => {
    modules.enabled = true;
    answer(false, false);
    const { result } = render();
    await waitFor(() => expect(requirementAsked).toBe(1));
    await waitFor(() => expect(result.current).toBe(false));
  });

  it("is false where a workflow exists", async () => {
    modules.enabled = true;
    answer(true, true);
    const { result } = render();
    await waitFor(() => expect(workflowAsked).toBe(1));
    expect(requirementAsked).toBe(0);
    expect(result.current).toBe(false);
  });

  it("asks nothing and is false while the approvals module is off", () => {
    modules.enabled = false;
    const { result } = render();
    expect(result.current).toBe(false);
  });

  it("asks nothing and is false when there is no draft to confirm", () => {
    modules.enabled = true;
    answer(false, true);
    const { result } = renderHook(
      () => ({
        refused: useDraftConfirmRefused(null),
        fetching: useIsFetching(),
      }),
      { wrapper: QueryWrapper },
    );
    expect(result.current).toEqual({ refused: false, fetching: 0 });
  });
});

describe("useConfirmDraftPurchaseOrder", () => {
  it("confirms a draft through the purchase-orders contract", async () => {
    modules.enabled = true;
    let method = "";
    let path = "";
    server.use(
      http.post("/api/v1/purchase-orders/po-draft/confirm", ({ request }) => {
        method = request.method;
        path = new URL(request.url).pathname;
        return HttpResponse.json(
          order({
            id: "po-draft",
            number: "PO/2026/004",
            status: "CONFIRMED",
          }),
        );
      }),
    );

    const { result } = renderHook(() => useConfirmDraftPurchaseOrder(), {
      wrapper: QueryWrapper,
    });
    const confirmed = await result.current.mutateAsync("po-draft");

    expect(confirmed.status).toBe("CONFIRMED");
    expect(method).toBe("POST");
    expect(path).toBe("/api/v1/purchase-orders/po-draft/confirm");
  });
});

describe("useOrderSupplier", () => {
  it("returns the partner of the order a link points at", async () => {
    modules.enabled = true;
    server.use(
      http.get("/api/v1/purchase-orders/po-9", () =>
        HttpResponse.json(order({ id: "po-9", partner_id: "partner-9" })),
      ),
    );

    const { result } = renderHook(() => useOrderSupplier("po-9"), {
      wrapper: QueryWrapper,
    });

    await waitFor(() => expect(result.current.partnerId).toBe("partner-9"));
  });

  it("has no supplier and asks nothing when there is no order id", () => {
    modules.enabled = true;
    const { result } = renderHook(() => useOrderSupplier(null), {
      wrapper: QueryWrapper,
    });

    expect(result.current.partnerId).toBeNull();
    expect(result.current.fetchStatus).toBe("idle");
  });
});

describe("useOrderOpenReceipts", () => {
  const receipt = (id: string, status: string, holdsOwedGoods = true) => ({
    id,
    number: `REC/${id}`,
    type: "IN",
    status,
    created_at: "2026-10-02T00:00:00Z",
    holds_owed_goods: holdsOwedGoods,
  });

  it("keeps the receipts that still expect goods and drops the posted ones", async () => {
    modules.enabled = true;
    server.use(
      http.get("/api/v1/purchase-orders/po-1/linked-receipts", () =>
        HttpResponse.json({
          items: [
            receipt("a", "DRAFT"),
            receipt("b", "COMPLETED"),
            receipt("c", "PENDING_APPROVAL"),
            receipt("d", "CANCELLED"),
            receipt("e", "CONFIRMED"),
          ],
          has_more: false,
        }),
      ),
    );

    const { result } = renderHook(() => useOrderOpenReceipts("po-1"), {
      wrapper: QueryWrapper,
    });

    await waitFor(() => expect(result.current.receipts).toHaveLength(3));
    expect(result.current.receipts.map((r) => r.id)).toEqual(["a", "c", "e"]);
  });

  it("names no open receipt that holds nothing the order still owes", async () => {
    // A draft for a product the order no longer expects, or a correction of
    // an earlier receipt, is open but speaks for none of what is owed.
    modules.enabled = true;
    server.use(
      http.get("/api/v1/purchase-orders/po-1/linked-receipts", () =>
        HttpResponse.json({
          items: [receipt("a", "DRAFT", false), receipt("b", "CONFIRMED")],
          has_more: false,
        }),
      ),
    );

    const { result } = renderHook(() => useOrderOpenReceipts("po-1"), {
      wrapper: QueryWrapper,
    });

    await waitFor(() => expect(result.current.receipts).toHaveLength(1));
    expect(result.current.receipts.map((r) => r.id)).toEqual(["b"]);
  });

  it("reports a failed read instead of passing it off as no open receipts", async () => {
    modules.enabled = true;
    server.use(
      http.get("/api/v1/purchase-orders/po-1/linked-receipts", () =>
        HttpResponse.json({ detail: "boom" }, { status: 500 }),
      ),
    );

    const { result } = renderHook(() => useOrderOpenReceipts("po-1"), {
      wrapper: QueryWrapper,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.receipts).toEqual([]);
  });
});
