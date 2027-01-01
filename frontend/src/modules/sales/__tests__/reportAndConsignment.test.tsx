/**
 * The sales and margin report, and the goods at a partner with "settle what sold".
 */
import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { withLanguage } from "@/test/mocks/i18n";
import { ModulesProvider } from "@/contexts/ModulesContext";
import type { SlotDataMap } from "@/module-sdk";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";

import { GoodsAtPartner } from "../components/GoodsAtPartner";
import { PartnerSales } from "../components/PartnerSales";
import ReportPage from "../pages/ReportPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const PARTNER_ID = "44444444-4444-4444-8444-444444444444";
const PRODUCT_ID = "11111111-1111-4111-8111-111111111111";
const PLACE_ID = "77777777-7777-4777-8777-777777777777";

const report = {
  date_from: "2026-11-01",
  date_to: "2026-11-30",
  currency: "EUR",
  totals: {
    sales: "232.50",
    services: "15.00",
    without_cost: "97.50",
    cost: "80.00",
    margin: "40.00",
    margin_percent: "33.3",
    owed_now: "61.50",
    owing_customers: 2,
  },
  products: [
    {
      product_template_id: PRODUCT_ID,
      name: "Raspberry syrup",
      is_service: false,
      quantity: "5.000",
      unit: "pcs",
      sales: "57.50",
      sales_without_cost: "57.50",
      cost: null,
      margin: null,
      margin_percent: null,
    },
    {
      product_template_id: null,
      name: "Delivery",
      is_service: true,
      quantity: "1.000",
      unit: null,
      sales: "15.00",
      sales_without_cost: "0.00",
      cost: null,
      margin: null,
      margin_percent: null,
    },
  ],
  customers: [
    {
      partner_id: PARTNER_ID,
      name: "Cafe Rose",
      orders: 1,
      sales: "232.50",
      services: "15.00",
      sales_without_cost: "97.50",
      margin: "40.00",
      margin_percent: "33.3",
    },
  ],
};

const nettedReport = {
  date_from: "2026-11-01",
  date_to: "2026-11-30",
  currency: "USD",
  totals: {
    sales: "12.50",
    services: "12.50",
    without_cost: "0.00",
    cost: "0.00",
    margin: "0.00",
    margin_percent: null,
    owed_now: "12.50",
    owing_customers: 1,
  },
  products: [
    {
      product_template_id: PRODUCT_ID,
      name: "Raspberry syrup",
      is_service: false,
      quantity: "0.000",
      unit: "pcs",
      sales: "0.00",
      sales_without_cost: "0.00",
      cost: "0.00",
      margin: "0.00",
      margin_percent: null,
    },
    {
      product_template_id: null,
      name: "Delivery",
      is_service: true,
      quantity: "1.000",
      unit: null,
      sales: "12.50",
      sales_without_cost: "0.00",
      cost: null,
      margin: null,
      margin_percent: null,
    },
  ],
  customers: [
    {
      partner_id: PARTNER_ID,
      name: "Kawiarnia Polna",
      orders: 1,
      sales: "12.50",
      services: "12.50",
      sales_without_cost: "0.00",
      margin: null,
      margin_percent: null,
    },
  ],
};

function held(left: string | null) {
  const sold = left === null ? null : (10 - Number(left)).toFixed(3);
  return {
    places: [{ id: PLACE_ID, name: "Cafe shelf" }],
    location_id: PLACE_ID,
    last_settled_on: null,
    price_list_name: "Cafes",
    lines: [
      {
        product_template_id: PRODUCT_ID,
        name: "Raspberry syrup",
        unit: "pcs",
        on_record: "10.000",
        sold,
        unit_price: sold === null ? null : "11.500000",
        value: sold === null ? null : "46.00",
      },
    ],
    total_net: sold === null ? "0.00" : "46.00",
  };
}

function renderWithin(element: React.ReactElement) {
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
        <MemoryRouter>
          <HeaderHost>{element}</HeaderHost>
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  signInWith([
    "sales:read",
    "sales:margin",
    "warehouse:read",
    "warehouse:write",
  ]);
  withModules("sales", "warehouse", "partners");
});

afterEach(() => {
  signOut();
});

describe("the sales and margin report", () => {
  beforeEach(() => {
    server.use(
      http.get("/api/v1/sales/report", () => HttpResponse.json(report)),
    );
  });

  it("says which file did not download when the server refuses it", async () => {
    server.use(
      http.get("/api/v1/sales/report.csv", () =>
        HttpResponse.json({ detail: "boom" }, { status: 500 }),
      ),
    );
    const user = renderWithin(<ReportPage />);

    await user.click(
      await screen.findByRole("button", { name: "Download CSV" }),
    );

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringMatching(
          /^Could not download the file sales-[\d-]+\.csv\.$/,
        ),
      ),
    );
  });

  it("says on a phone too that the amounts are net", async () => {
    renderWithin(<ReportPage />);

    // The page header drops its subtitle below this width.
    expect(await screen.findByText(/^Amounts before tax/)).toHaveClass(
      "sm:hidden",
    );
  });

  it("writes the margin as one figure with its percentage", async () => {
    renderWithin(<ReportPage />);

    // A tile too narrow for both wraps between them; a separator there would
    // hang at the end of the line and read as two figures.
    expect(
      await screen.findByText(/^\D*40\.00\D* \(33\.3%\)$/),
    ).toBeInTheDocument();
  });

  it("says what has no known cost and never gives it a margin", async () => {
    renderWithin(<ReportPage />);

    expect(
      await screen.findByText(/of which .*97\.50 without a known cost/),
    ).toBeInTheDocument();
    expect(screen.getByText(/15\.00 services/)).toBeInTheDocument();
    const products = screen.getByRole("table", { name: "By product" });
    const syrup = within(products).getByRole("row", { name: /Raspberry/ });
    expect(within(syrup).getByText("not known")).toBeInTheDocument();
    const delivery = within(products).getByRole("row", { name: /Delivery/ });
    expect(within(delivery).getByText("service")).toBeInTheDocument();
    const customers = screen.getByRole("table", { name: "By customer" });
    expect(
      within(customers).getByRole("row", { name: /Cafe Rose/ }),
    ).toHaveTextContent("33.3%");
    expect(
      screen.getByRole("button", { name: "Download CSV" }),
    ).toBeInTheDocument();
  });

  it("prints each product's quantity with the unit in the reader's language", async () => {
    await withLanguage("pl", async () => {
      renderWithin(<ReportPage />);
      expect((await screen.findAllByText("5 szt.")).length).toBeGreaterThan(0);
      expect(screen.queryByText(/5 pcs/)).not.toBeInTheDocument();
    });
  });

  it("does not call a fully returned product or a service-only customer 'no cost'", async () => {
    server.use(
      http.get("/api/v1/sales/report", () => HttpResponse.json(nettedReport)),
    );
    renderWithin(<ReportPage />);

    expect(await screen.findByText(/12\.50 services/)).toBeInTheDocument();
    expect(screen.queryByText(/without a known cost/)).not.toBeInTheDocument();
    const products = screen.getByRole("table", { name: "By product" });
    const syrup = within(products).getByRole("row", { name: /Raspberry/ });
    expect(within(syrup).queryByText("not known")).not.toBeInTheDocument();
    expect(within(syrup).getByText("—")).toBeInTheDocument();
    const customers = screen.getByRole("table", { name: "By customer" });
    const kawiarnia = within(customers).getByRole("row", {
      name: /Kawiarnia Polna/,
    });
    expect(within(kawiarnia).getByText("service")).toBeInTheDocument();
    expect(within(kawiarnia).queryByText("not known")).not.toBeInTheDocument();
  });

  it("names its figure net sales rather than sharing the word with the partner tab", async () => {
    renderWithin(<ReportPage />);

    expect(
      (await screen.findAllByText("Sales before tax")).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText("Sales")).not.toBeInTheDocument();
  });
});

describe("the goods at a partner", () => {
  it("shows what sold from what is left and settles it with one press", async () => {
    let sent: unknown;
    let press: string | null = null;
    server.use(
      http.get("/api/v1/sales/partners/:id/held", ({ request }) => {
        const left = new URL(request.url).searchParams.get("left");
        return HttpResponse.json(held(left ? left.split(":")[1] : null));
      }),
      http.post(
        "/api/v1/warehouse/partner-settlements",
        async ({ request }) => {
          sent = await request.json();
          press = request.headers.get("Idempotency-Key");
          return HttpResponse.json({}, { status: 201 });
        },
      ),
    );
    const user = renderWithin(<GoodsAtPartner partnerId={PARTNER_ID} />);
    const settle = await screen.findByRole("button", {
      name: "Settle what sold",
    });
    expect(settle).toBeDisabled();

    await user.type(
      screen.getByRole("textbox", { name: "Remaining: Raspberry syrup" }),
      "6",
    );
    expect(await screen.findByText(/4 × .*11\.50/)).toBeInTheDocument();
    await waitFor(() => expect(settle).toBeEnabled());
    await user.click(settle);

    await waitFor(() => expect(sent).toBeDefined());
    expect(sent).toEqual({
      partner_id: PARTNER_ID,
      location_id: PLACE_ID,
      lines: [
        {
          product_template_id: PRODUCT_ID,
          left_quantity: "6",
          unit_price: null,
        },
      ],
    });
    expect(press).toBeTruthy();
  });

  it("settles nothing while one remaining count cannot be read", async () => {
    const two = (left: string | null) => {
      const one = held(left);
      const juice = {
        ...one.lines[0]!,
        product_template_id: "99999999-9999-4999-8999-999999999999",
        name: "Apple juice",
        sold: null,
        unit_price: null,
        value: null,
      };
      return { ...one, lines: [...one.lines, juice] };
    };
    server.use(
      http.get("/api/v1/sales/partners/:id/held", ({ request }) => {
        const left = new URL(request.url).searchParams.get("left");
        return HttpResponse.json(two(left ? left.split(":")[1]! : null));
      }),
    );
    const user = renderWithin(<GoodsAtPartner partnerId={PARTNER_ID} />);
    const settle = await screen.findByRole("button", {
      name: "Settle what sold",
    });
    await user.type(
      screen.getByRole("textbox", { name: "Remaining: Raspberry syrup" }),
      "6",
    );
    await waitFor(() => expect(settle).toBeEnabled());
    const total = screen.getByText(
      "Total before tax, price list “Cafes”",
    ).parentElement!;
    expect(total).toHaveTextContent("46.00");

    const juice = screen.getByRole("textbox", {
      name: "Remaining: Apple juice",
    });
    await user.type(juice, "1,250");

    expect(juice).toHaveAccessibleDescription(
      "Write the number like 1200.5, without a thousands separator.",
    );
    expect(settle).toBeDisabled();
    expect(total).toHaveTextContent("—");
    expect(total).not.toHaveTextContent(/\d/);

    await user.clear(juice);
    await waitFor(() => expect(total).toHaveTextContent("46.00"));
  });

  it("shows no total while a sold product has no price", async () => {
    const unpriced = held("6");
    unpriced.lines[0]!.unit_price = null;
    unpriced.lines[0]!.value = null;
    unpriced.total_net = "0.00";
    server.use(
      http.get("/api/v1/sales/partners/:id/held", () =>
        HttpResponse.json(unpriced),
      ),
    );
    renderWithin(<GoodsAtPartner partnerId={PARTNER_ID} />);

    const total = (
      await screen.findByText("Total before tax, price list “Cafes”")
    ).parentElement!;
    expect(total).toHaveTextContent("—");
    expect(total).not.toHaveTextContent(/\d/);
  });

  it("shows what is on record in the reader's unit word", async () => {
    server.use(
      http.get("/api/v1/sales/partners/:id/held", () =>
        HttpResponse.json(held(null)),
      ),
    );
    await withLanguage("pl", async () => {
      renderWithin(<GoodsAtPartner partnerId={PARTNER_ID} />);
      expect((await screen.findAllByText("10 szt.")).length).toBeGreaterThan(0);
      expect(screen.queryByText(/10 pcs/)).not.toBeInTheDocument();
    });
  });

  it("offers no move to who may write in the warehouse but not read it", async () => {
    signInWith(["sales:read", "warehouse:write"]);
    server.use(
      http.get("/api/v1/sales/partners/:id/held", () =>
        HttpResponse.json(held(null)),
      ),
    );
    renderWithin(<GoodsAtPartner partnerId={PARTNER_ID} />);

    expect(
      await screen.findByRole("button", { name: "Settle what sold" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Bring goods" }),
    ).not.toBeInTheDocument();
  });

  it("offers no settling to who may not write in the warehouse", async () => {
    signInWith(["sales:read", "sales:write"]);
    server.use(
      http.get("/api/v1/sales/partners/:id/held", () =>
        HttpResponse.json(held(null)),
      ),
    );
    renderWithin(<GoodsAtPartner partnerId={PARTNER_ID} />);

    expect(
      await screen.findByRole("table", { name: "Goods at the partner" }),
    ).toHaveTextContent("Raspberry syrup");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Settle what sold" }),
    ).not.toBeInTheDocument();
  });

  it("stands on the partner's Sales tab", async () => {
    server.use(
      http.get("/api/v1/sales/partners/:id/held", () =>
        HttpResponse.json(held(null)),
      ),
      http.get("/api/v1/sales/partners/:id/sales", () =>
        HttpResponse.json({
          month_sales: "0.00",
          owed_now: "0.00",
          last_order_id: null,
          orders: [],
        }),
      ),
      http.get("/api/v1/sales/partners/:id/terms", () =>
        HttpResponse.json(null),
      ),
      http.get("/api/v1/sales/partners/:id/standing-orders", () =>
        HttpResponse.json({ items: [] }),
      ),
    );
    renderWithin(
      <PartnerSales
        data={{ partner: { id: PARTNER_ID } } as SlotDataMap["partner_tab"]}
      />,
    );

    expect(
      await screen.findByRole("table", { name: "Goods at the partner" }),
    ).toHaveTextContent("Raspberry syrup");
    expect(screen.getByRole("link", { name: "Bring goods" })).toHaveAttribute(
      "href",
      "/warehouse/move",
    );
  });

  it("names the partner month figure as gross confirmed orders, not sales", async () => {
    server.use(
      http.get("/api/v1/sales/partners/:id/held", () =>
        HttpResponse.json(held(null)),
      ),
      http.get("/api/v1/sales/partners/:id/sales", () =>
        HttpResponse.json({
          month_sales: "30.76",
          owed_now: "0.00",
          last_order_id: null,
          orders: [],
        }),
      ),
      http.get("/api/v1/sales/partners/:id/terms", () =>
        HttpResponse.json(null),
      ),
      http.get("/api/v1/sales/partners/:id/standing-orders", () =>
        HttpResponse.json({ items: [] }),
      ),
    );
    renderWithin(
      <PartnerSales
        data={{ partner: { id: PARTNER_ID } } as SlotDataMap["partner_tab"]}
      />,
    );

    expect(
      await screen.findByText("Confirmed orders this month"),
    ).toBeInTheDocument();
    expect(screen.getByText("with tax, by order date")).toBeInTheDocument();
    expect(screen.queryByText("Sales this month")).not.toBeInTheDocument();
  });

  it("draws no card for a partner with no place of their own", async () => {
    let asked = false;
    server.use(
      http.get("/api/v1/sales/partners/:id/held", () => {
        asked = true;
        return HttpResponse.json({
          places: [],
          location_id: null,
          lines: [],
          total_net: "0.00",
        });
      }),
    );
    renderWithin(<GoodsAtPartner partnerId={PARTNER_ID} />);

    await waitFor(() => expect(asked).toBe(true));
    await waitFor(() =>
      expect(
        screen.queryByText("Goods at the partner"),
      ).not.toBeInTheDocument(),
    );
  });

  it("takes the rate when the partner's currency has no order yet", async () => {
    let sent: unknown;
    server.use(
      http.get("/api/v1/sales/partners/:id/held", () =>
        HttpResponse.json({
          ...held("6"),
          currency: "USD",
          exchange_rate: null,
        }),
      ),
      http.post(
        "/api/v1/warehouse/partner-settlements",
        async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json({}, { status: 201 });
        },
      ),
    );
    const user = renderWithin(<GoodsAtPartner partnerId={PARTNER_ID} />);
    const rate = await screen.findByLabelText("Rate (USD)");
    expect(rate).toHaveValue("");
    const settle = screen.getByRole("button", { name: "Settle what sold" });
    expect(settle).toBeDisabled();

    await user.type(rate, "4.25");
    await waitFor(() => expect(settle).toBeEnabled());
    await user.click(settle);

    await waitFor(() =>
      expect(sent).toEqual({
        partner_id: PARTNER_ID,
        location_id: PLACE_ID,
        exchange_rate: "4.25",
        lines: [
          {
            product_template_id: PRODUCT_ID,
            left_quantity: null,
            unit_price: null,
          },
        ],
      }),
    );
  });

  it("pre-fills the last rate and settles in the partner's currency", async () => {
    let sent: unknown;
    server.use(
      http.get("/api/v1/sales/partners/:id/held", () =>
        HttpResponse.json({
          ...held("6"),
          currency: "USD",
          exchange_rate: "4.25",
        }),
      ),
      http.post(
        "/api/v1/warehouse/partner-settlements",
        async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json({}, { status: 201 });
        },
      ),
    );
    const user = renderWithin(<GoodsAtPartner partnerId={PARTNER_ID} />);
    const rate = await screen.findByLabelText("Rate (USD)");
    expect(rate).toHaveValue("4.25");
    const settle = screen.getByRole("button", { name: "Settle what sold" });
    await waitFor(() => expect(settle).toBeEnabled());
    await user.click(settle);

    await waitFor(() => expect(sent).toMatchObject({ exchange_rate: "4.25" }));
  });
});
