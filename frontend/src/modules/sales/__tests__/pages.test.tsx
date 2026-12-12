import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { onePage } from "@/test/mocks/page";

import OrderDetailPage from "../pages/OrderDetailPage";
import PricesPage from "../pages/PricesPage";
import StartPage from "../pages/StartPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const ORDER_ID = "33333333-3333-4333-8333-333333333333";
const PARTNER_ID = "44444444-4444-4444-8444-444444444444";
const PRODUCT_ID = "11111111-1111-4111-8111-111111111111";

const money = {
  total_net: "100.00",
  total_tax: "23.00",
  total_gross: "123.00",
  paid: "0.00",
  shipped_gross: "61.50",
  owed_now: "61.50",
  balance_to_return: "0.00",
  payment_state: "unpaid",
  due_on: null,
};

const line = {
  id: "55555555-5555-4555-8555-555555555555",
  line_number: 1,
  product_template_id: PRODUCT_ID,
  name: "Raspberry syrup",
  is_stock: true,
  quantity: "10.000",
  uom_id: null,
  list_price: "10.000000",
  price_source: "customer",
  price_source_name: null,
  discount_percent: "0",
  unit_price: "10.00",
  tax_rate: "23",
  promised_date: null,
  line_net: "100.00",
  line_tax: "23.00",
  line_gross: "123.00",
  quantity_shipped: "5.000",
  quantity_reserved: "5.000",
  note: null,
  reserve_state: "full",
  goods_available: null,
  locked_reason: null,
};

const order = {
  id: ORDER_ID,
  number: "ZK/2026/0001",
  status: "CONFIRMED",
  shipping_state: "partly_shipped",
  origin: "typed",
  partner_id: PARTNER_ID,
  partner_name: "Cafe Rose",
  promised_date: null,
  customer_reference: null,
  delivery_address: null,
  payment_terms_days: 14,
  note: null,
  currency: "EUR",
  exchange_rate: null,
  valid_until: null,
  dispatch_location_id: null,
  version: 3,
  ended_by: null,
  ended_reason: null,
  ended_at: null,
  last_shipped_on: null,
  external_invoice_number: null,
  confirmed_at: null,
  created_at: "2026-12-01T10:00:00Z",
  late: false,
  money,
  lines: [line],
  documents: [
    {
      document_id: "66666666-6666-4666-8666-666666666666",
      number: "WZ/2026/0001",
      status: "DRAFT",
      held_by: null,
      state: "waiting_approval",
    },
  ],
  payments: [],
};

const start = {
  counts: {
    late: 2,
    ready_to_ship: 3,
    waiting_for_goods: 1,
    goods_arrived: 1,
    owed_now: "240.00",
    owed_orders: 2,
  },
  todo: [
    {
      order_id: ORDER_ID,
      number: "ZK/2026/0001",
      partner_name: "Cafe Rose",
      kind: "arrived",
      promised_date: null,
    },
  ],
  owed: [],
  awaiting_confirmation: [],
};

function renderPage(
  element: React.ReactElement,
  route = "/sales",
  path?: string,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  function HeaderHost({ children }: { children: React.ReactNode }) {
    const [data, setData] = React.useState<PageHeaderData>({});
    return (
      <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
        {data.actions}
        {children}
      </PageHeaderContext.Provider>
    );
  }
  render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <MemoryRouter initialEntries={[route]}>
          <HeaderHost>
            {path ? (
              <Routes>
                <Route path={path} element={element} />
              </Routes>
            ) : (
              element
            )}
          </HeaderHost>
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  signInWith(["sales:read", "sales:write"]);
  withModules("sales", "warehouse", "partners");
  server.use(
    http.get("/api/v1/sales/start", () => HttpResponse.json(start)),
    http.get("/api/v1/sales/orders/:id", () => HttpResponse.json(order)),
    http.get("/api/v1/sales/price-lists", () => HttpResponse.json(onePage([]))),
  );
});

afterEach(() => {
  signOut();
});

describe("the start screen", () => {
  it("counts what waits and lists what a person has to do", async () => {
    renderPage(<StartPage />);
    expect(await screen.findByText("Owed now")).toBeInTheDocument();
    expect(screen.getByText("Ready to ship")).toBeInTheDocument();
    expect(
      await screen.findByText(/Cafe Rose: the goods arrived/),
    ).toBeInTheDocument();
  });
});

describe("an order", () => {
  it("shows a WZ held by approvals as reserved and waiting for approval", async () => {
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    expect(await screen.findByText("WZ/2026/0001")).toBeInTheDocument();
    expect(
      screen.getByText("Reserved, waiting for approval"),
    ).toBeInTheDocument();
  });

  it("says what is owed now and keeps the balance to return off an open order", async () => {
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    const owed = await screen.findByText("Owed now");
    expect(owed).toBeInTheDocument();
    expect(screen.queryByText("Balance to return")).not.toBeInTheDocument();
  });

  it("shows the balance to return on a closed order", async () => {
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          status: "CLOSED",
          shipping_state: "closed_remainder",
          money: {
            ...money,
            paid: "100.00",
            owed_now: "0.00",
            balance_to_return: "38.50",
          },
        }),
      ),
    );
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    expect(await screen.findByText("Balance to return")).toBeInTheDocument();
  });

  it("sends the version it read when it is confirmed", async () => {
    let sent: unknown;
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          status: "OFFER",
          shipping_state: "offer",
          documents: [],
        }),
      ),
      http.post("/api/v1/sales/orders/:id/confirm", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(order);
      }),
    );
    const user = renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    await user.click(await screen.findByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(sent).toMatchObject({ version: 3 }));
  });
});

describe("the prices screen", () => {
  const prices = {
    items: [
      {
        product_template_id: PRODUCT_ID,
        name: "Raspberry syrup",
        unit: "pcs",
        base_price: "11.500000",
        price: "11.500000",
        source: "base",
        tax_rate: "23",
        version: 1,
      },
    ],
    total: 1,
    offset: 0,
    limit: 50,
  };

  it("shows no cost or margin column without the margin permission", async () => {
    server.use(
      http.get("/api/v1/sales/prices", () => HttpResponse.json(prices)),
    );
    renderPage(<PricesPage />, "/sales/prices");
    expect(await screen.findByText("Raspberry syrup")).toBeInTheDocument();
    expect(screen.queryByText("Margin")).not.toBeInTheDocument();
  });

  it("says no cost when the cost is unknown, for those who may see it", async () => {
    signInWith(["sales:read", "sales:write", "sales:margin"]);
    server.use(
      http.get("/api/v1/sales/prices", () =>
        HttpResponse.json({
          ...prices,
          items: [
            {
              ...prices.items[0],
              cost: null,
              margin_percent: null,
              no_cost: true,
            },
          ],
        }),
      ),
    );
    renderPage(<PricesPage />, "/sales/prices");
    const row = (await screen.findByText("Raspberry syrup")).closest("tr");
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText("no cost")).toBeInTheDocument();
    expect(screen.getByText("Margin")).toBeInTheDocument();
  });
});
