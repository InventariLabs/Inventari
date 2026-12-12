import { describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";

import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { render, screen, waitFor } from "@/test/utils";

import type { Order, OrderLine } from "../api/sales";
import { LineSheet } from "../components/OrderSheets";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const ORDER_ID = "33333333-3333-4333-8333-333333333333";
const LINE_ID = "55555555-5555-4555-8555-555555555555";

const order = { id: ORDER_ID, version: 3 } as Order;
const line = {
  id: LINE_ID,
  name: "Raspberry syrup",
  quantity: "30.000",
  discount_percent: "7",
  list_price: "11.500000",
  unit_price: "10.70",
  quantity_shipped: "0.000",
  note: null,
} as OrderLine;

describe("the line sheet", () => {
  it("shows the net price before the discount and sends only what changed", async () => {
    let sent: unknown;
    server.use(
      http.patch(
        "/api/v1/sales/orders/:id/lines/:lineId",
        async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json(order);
        },
      ),
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json(onePage([])),
      ),
    );
    const user = userEvent.setup();
    render(<LineSheet order={order} line={line} onClose={vi.fn()} />);

    // 11.50 is the price the discount applies to; 10.70 is what the order charges.
    const price = screen.getByLabelText("Net price before discount");
    expect(price).toHaveValue("11.5");

    await user.clear(price);
    await user.type(price, "11");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sent).toEqual({ version: 3, unit_price: "11" }));
  });
});
