import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import { render, screen } from "@/test/utils";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { purchaseOrderRow } from "@/test/factories/purchaseOrders";
import type { PurchaseOrder } from "@/modules/purchase_orders/types/purchase-orders";
import type { Partner } from "@/types";
import PartnerPurchaseOrdersTab from "./PartnerPurchaseOrdersTab";

const partner = { id: "p1", name: "Hurtownia ABC" } as Partner;

const order = {
  id: "po-1",
  organization_id: "org-1",
  number: "PO/2026/007",
  status: "CONFIRMED",
  partner_id: "p1",
  partner_name: "Hurtownia ABC",
  scheduled_date: null,
  notes: null,
  currency: "PLN",
  created_by: "u1",
  created_at: "2026-11-01T10:00:00Z",
  updated_at: "2026-11-01T10:00:00Z",
  lines: [],
} as unknown as PurchaseOrder;

let asked: URLSearchParams | null = null;

function serveOrders(items: PurchaseOrder[], total: number) {
  server.use(
    http.get("/api/v1/modules/my", () =>
      HttpResponse.json(["core", "purchase_orders"]),
    ),
    http.get("/api/v1/purchase-orders", ({ request }) => {
      asked = new URL(request.url).searchParams;
      return HttpResponse.json({
        items: items.map(purchaseOrderRow),
        total,
        offset: 0,
        limit: 10,
      });
    }),
  );
}

beforeEach(() => {
  asked = null;
  signInWith(["purchase_orders:read"]);
});

afterEach(() => {
  signOut();
});

describe("the partner page's Purchases tab", () => {
  it("lists the orders placed with the partner and leads to all of them", async () => {
    serveOrders([order], 3);
    const user = userEvent.setup();

    render(<PartnerPurchaseOrdersTab data={{ partner }} />);

    expect((await screen.findAllByText("PO/2026/007"))[0]).toBeVisible();
    expect(asked?.get("partner_id")).toBe("p1");
    await user.click(
      screen.getByRole("button", { name: "All purchase orders" }),
    );
    expect(window.location.pathname).toBe("/purchase-orders");
    expect(window.location.search).toBe("?partner_id=p1");
  });

  it("says no order was placed with the partner yet", async () => {
    serveOrders([], 0);

    render(<PartnerPurchaseOrdersTab data={{ partner }} />);

    expect(
      await screen.findByText("No purchase orders with this partner yet"),
    ).toBeVisible();
  });
});
