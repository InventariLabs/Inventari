import React from "react";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { addDays, format } from "date-fns";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { onePage } from "@/test/mocks/page";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { useFormGuardStore } from "@/store/formGuardStore";
import { withLanguage } from "@/test/mocks/i18n";
import { formatDate } from "@/utils/formatters";
import type { SlotDataMap } from "@/module-sdk";

import { StandingOrders } from "../components/StandingOrders";
import { PartnerSales } from "../components/PartnerSales";
import { TermsForm } from "../components/TermsForm";
import OrderDetailPage from "../pages/OrderDetailPage";
import StartPage from "../pages/StartPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

// The real DateInput is a popover calendar; these tests only need the day
// the screen sends.
vi.mock("@/components/ui/DateInput", () => ({
  DateInput: (props: {
    label: string;
    value: string;
    onChange: (value: string) => void;
  }) => (
    <input
      aria-label={props.label}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));

const ORDER_ID = "33333333-3333-4333-8333-333333333333";
const LINE_ID = "55555555-5555-4555-8555-555555555555";
const PRODUCT_ID = "11111111-1111-4111-8111-111111111111";
const PARTNER_ID = "44444444-4444-4444-8444-444444444444";
const NEXT_DAY = format(addDays(new Date(), 8), "yyyy-MM-dd");

const line = {
  id: LINE_ID,
  line_number: 1,
  product_template_id: PRODUCT_ID,
  name: "Raspberry syrup",
  is_stock: true,
  quantity: "30.000",
  uom_id: null,
  list_price: "10.000000",
  price_source: "base",
  price_source_name: null,
  discount_percent: "0",
  unit_price: "10.00",
  tax_rate: "23",
  promised_date: null,
  line_net: "300.00",
  line_tax: "69.00",
  line_gross: "369.00",
  quantity_shipped: "0.000",
  quantity_returned: "0.000",
  quantity_reserved: "12.000",
  note: null,
  reserve_state: "partial",
  goods_available: null,
  locked_reason: null,
  promises: [] as unknown[],
};

const order = {
  id: ORDER_ID,
  number: "ZK/2026/0001",
  status: "CONFIRMED",
  urgent: true,
  shipping_state: "confirmed",
  origin: "typed",
  partner_id: null,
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
  money: {
    total_net: "300.00",
    total_tax: "69.00",
    total_gross: "369.00",
    paid: "0.00",
    shipped_gross: "0.00",
    owed_now: "0.00",
    balance_to_return: "0.00",
    payment_state: "unpaid",
    due_on: null,
  },
  lines: [line],
  documents: [],
  payments: [],
  invoice_records: [],
};

function renderPage(
  element: React.ReactElement,
  route = "/",
  path?: string,
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  }),
) {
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

function orderIs(body: Record<string, unknown>) {
  server.use(
    http.get("/api/v1/sales/orders/:id", () => HttpResponse.json(body)),
  );
}

function openOrder() {
  return renderPage(
    <OrderDetailPage />,
    `/sales/orders/${ORDER_ID}`,
    "/sales/orders/:id",
  );
}

beforeEach(() => {
  signInWith(["sales:read", "sales:write", "purchase_orders:write"]);
  withModules("sales", "warehouse", "purchase_orders");
});

afterEach(() => {
  signOut();
});

describe("goods coming back from the customer", () => {
  it("records what comes back of a shipped line, and why", async () => {
    let sent: unknown;
    const shipped = {
      ...order,
      lines: [
        { ...line, quantity_shipped: "30.000", quantity_reserved: "0.000" },
      ],
    };
    orderIs(shipped);
    server.use(
      http.post("/api/v1/sales/orders/:id/returns", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(shipped, { status: 201 });
      }),
    );
    const user = openOrder();

    await user.click(
      await screen.findByRole("button", { name: "Record a return" }),
    );
    const sheet = within(screen.getByRole("dialog"));
    await user.type(
      sheet.getByLabelText("Quantity coming back: Raspberry syrup"),
      "4",
    );
    const record = sheet.getByRole("button", { name: "Record the return" });
    const reason = sheet.getByLabelText(/^Reason for the return/);
    expect(reason).toHaveAttribute("aria-required", "true");
    expect(record).toHaveAccessibleDescription(
      "Fill in: Reason for the return.",
    );
    await user.selectOptions(reason, "OTHER");
    expect(sheet.getByRole("textbox", { name: /note/i })).toHaveAttribute(
      "aria-required",
      "true",
    );
    await user.selectOptions(reason, "WRONG_ITEM");
    expect(sheet.queryByText(/^Fill in:/)).not.toBeInTheDocument();
    await user.click(sheet.getByRole("button", { name: "Record the return" }));

    await waitFor(() =>
      expect(sent).toEqual({
        version: 3,
        reason_code: "WRONG_ITEM",
        notes: null,
        lines: [{ line_id: LINE_ID, quantity: "4" }],
      }),
    );
  });

  it("counts the return in the line's unit", async () => {
    orderIs({
      ...order,
      lines: [{ ...line, unit: "kg", quantity_shipped: "30.000" }],
    });
    const user = openOrder();

    await user.click(
      await screen.findByRole("button", { name: "Record a return" }),
    );
    const sheet = within(screen.getByRole("dialog"));
    expect(sheet.getByText("kg")).toBeInTheDocument();
    expect(sheet.getByText(/30 kg/)).toBeInTheDocument();
  });

  it("says what came back, and what on the shelf is too short-dated", async () => {
    orderIs({
      ...order,
      lines: [
        {
          ...line,
          quantity_shipped: "6.000",
          quantity_returned: "4.000",
          short_dated: "5.000",
        },
      ],
    });
    openOrder();

    expect(await screen.findByText("returned 4")).toBeInTheDocument();
    expect(
      screen.getByText("5 in stock expire too soon for this customer"),
    ).toBeInTheDocument();
  });
});

describe("a short line with purchase orders on", () => {
  it("orders what is short from a supplier in one press", async () => {
    let sent: unknown;
    const short = { ...order, can_order_from_supplier: true };
    orderIs(short);
    server.use(
      http.post(
        "/api/v1/sales/orders/:id/lines/:line/supplier-order",
        async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json(short, { status: 201 });
        },
      ),
    );
    const user = openOrder();

    await user.click(
      await screen.findByRole("button", {
        name: "Order from a supplier: Raspberry syrup",
      }),
    );

    await waitFor(() => expect(sent).toEqual({ version: 3 }));
  });
});

describe("a customer's standing orders", () => {
  it("prints its next and last dates in the reader's date format", async () => {
    const nextDate = format(addDays(new Date(), 7), "yyyy-MM-dd");
    const endDate = format(addDays(new Date(), 45), "yyyy-MM-dd");
    server.use(
      http.get("/api/v1/sales/partners/:id/standing-orders", () =>
        HttpResponse.json({
          items: [
            {
              id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              partner_id: PARTNER_ID,
              every_days: 7,
              next_date: nextDate,
              end_date: endDate,
              ended: false,
              problem: null,
              version: 1,
              lines: [
                {
                  product_template_id: null,
                  name: "Delivery",
                  quantity: "1.000",
                  unit_price: "15.00",
                },
              ],
            },
          ],
        }),
      ),
    );
    renderPage(<StandingOrders partnerId={PARTNER_ID} canWrite />);
    expect(
      await screen.findByText(new RegExp(`next ${formatDate(nextDate)}`)),
    ).toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`until ${formatDate(endDate)}`)),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(new RegExp(`${nextDate}|${endDate}`)),
    ).not.toBeInTheDocument();
  });

  it("reads why an order waits again on every visit", async () => {
    const reason = "This customer is inactive, so no order is written.";
    let problem: string | null = reason;
    server.use(
      http.get("/api/v1/sales/partners/:id/standing-orders", () =>
        HttpResponse.json({
          items: [
            {
              id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              partner_id: PARTNER_ID,
              every_days: 7,
              next_date: NEXT_DAY,
              end_date: null,
              ended: false,
              problem,
              version: 1,
              lines: [],
            },
          ],
        }),
      ),
      http.get("/api/v1/sales/start", () =>
        HttpResponse.json({
          currency: "EUR",
          counts: {
            late: 0,
            ready_to_ship: 0,
            waiting_for_goods: 0,
            goods_arrived: 0,
            owed_now: "0.00",
            owed_orders: 0,
            to_confirm: 0,
          },
          todo: [],
          owed: [],
          standing_problems: problem
            ? [
                {
                  partner_id: PARTNER_ID,
                  partner_name: "Café Aroma",
                  problem,
                },
              ]
            : [],
        }),
      ),
    );
    // Kept and fresh for good, as the application's five minutes are to a
    // quick return. Set afterwards: the test client's constructor keeps none.
    const client = new QueryClient();
    client.setDefaultOptions({
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
    });
    const both = (
      <>
        <StartPage />
        <StandingOrders partnerId={PARTNER_ID} canWrite />
      </>
    );
    renderPage(both, "/", undefined, client);
    await waitFor(() => expect(screen.getAllByText(reason)).toHaveLength(2));
    expect(screen.getByRole("link", { name: /Café Aroma/ })).toHaveAttribute(
      "href",
      `/partners/${PARTNER_ID}`,
    );

    cleanup();
    problem = null;
    renderPage(both, "/", undefined, client);
    await waitFor(() => {
      expect(screen.getByText("No orders yet")).toBeInTheDocument();
      expect(screen.getByText(/· next /)).toBeInTheDocument();
      expect(screen.queryByText(reason)).not.toBeInTheDocument();
    });
  });

  it("writes one for every second week", async () => {
    let sent: unknown;
    server.use(
      http.get("/api/v1/sales/partners/:id/standing-orders", () =>
        HttpResponse.json({ items: [] }),
      ),
      http.post(
        "/api/v1/sales/partners/:id/standing-orders",
        async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json({}, { status: 201 });
        },
      ),
    );
    const user = renderPage(<StandingOrders partnerId={PARTNER_ID} canWrite />);

    await user.click(
      await screen.findByRole("button", { name: "New standing order" }),
    );
    const sheet = within(screen.getByRole("dialog"));
    const save = sheet.getByRole("button", { name: "Save" });
    expect(save).toHaveAccessibleDescription(/^Fill in: .*Next order on/);
    await user.clear(sheet.getByLabelText(/^Every/));
    await user.type(sheet.getByLabelText(/^Every/), "2");
    await user.type(sheet.getByLabelText(/^Next order on/), NEXT_DAY);
    await user.click(sheet.getByRole("button", { name: "Add a service" }));
    await user.click(sheet.getAllByRole("button", { name: /^Remove line/ })[0]);
    await user.type(sheet.getByLabelText("Service or fee"), "Delivery");
    await user.type(sheet.getByLabelText("Price before tax"), "15");
    await user.click(sheet.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(sent).toEqual({
        every_days: 14,
        next_date: NEXT_DAY,
        end_date: null,
        lines: [{ name: "Delivery", quantity: "1", unit_price: "15" }],
      }),
    );
  });

  it("inflects the interval unit with the count in Polish", async () => {
    server.use(
      http.get("/api/v1/sales/partners/:id/standing-orders", () =>
        HttpResponse.json({ items: [] }),
      ),
    );
    await withLanguage("pl", async () => {
      const user = renderPage(
        <StandingOrders partnerId={PARTNER_ID} canWrite />,
      );
      await user.click(
        await screen.findByRole("button", { name: "Nowe zamówienie stałe" }),
      );
      const sheet = within(screen.getByRole("dialog"));
      expect(sheet.getByLabelText("Jednostka")).toHaveDisplayValue("tydzień");
      expect(
        sheet.getByRole("option", { name: "tydzień" }),
      ).toBeInTheDocument();
      await user.clear(sheet.getByLabelText(/^Co ile/));
      await user.type(sheet.getByLabelText(/^Co ile/), "2");
      expect(
        sheet.getByRole("option", { name: "tygodnie" }),
      ).toBeInTheDocument();
    });
  });

  it("keeps the customer's share of shelf life with the terms", async () => {
    let sent: unknown;
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json({ items: [] }),
      ),
      http.put("/api/v1/sales/partners/:id/terms", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({});
      }),
    );
    const user = renderPage(
      <TermsForm partnerId={PARTNER_ID} terms={null} onClose={() => {}} />,
    );

    await user.type(screen.getByLabelText("Minimum shelf life left, %"), "60");
    await user.click(screen.getByLabelText("Write standing orders as offers"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(sent).toMatchObject({
        min_shelf_life_percent: 60,
        standing_as_offer: true,
      }),
    );
  });

  it("refuses days to pay that are not a whole number instead of clearing the terms", async () => {
    let sent: unknown;
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json({ items: [] }),
      ),
      http.put("/api/v1/sales/partners/:id/terms", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({});
      }),
    );
    const user = renderPage(
      <TermsForm
        partnerId={PARTNER_ID}
        terms={{
          partner_id: PARTNER_ID,
          price_list_id: null,
          payment_terms_days: 14,
          delivery_address: null,
          min_shelf_life_percent: null,
          standing_as_offer: false,
          version: 2,
        }}
        onClose={() => {}}
      />,
    );

    const field = screen.getByLabelText("Days to pay");
    await user.clear(field);
    await user.type(field, "14 dni");
    expect(
      screen.getByText("A whole number from 0 to 365"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(sent).toBeUndefined();
  });

  it("asks before leaving only after the customer's terms were changed", async () => {
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json({ items: [] }),
      ),
    );
    useFormGuardStore.getState().setDirtyForm(null);
    const user = renderPage(
      <TermsForm
        partnerId={PARTNER_ID}
        terms={{
          partner_id: PARTNER_ID,
          price_list_id: null,
          payment_terms_days: 14,
          delivery_address: null,
          min_shelf_life_percent: 60,
          standing_as_offer: false,
          version: 2,
        }}
        onClose={() => {}}
      />,
    );

    expect(useFormGuardStore.getState().dirtyForm).toBeNull();
    await user.clear(screen.getByLabelText("Minimum shelf life left, %"));
    await user.type(screen.getByLabelText("Minimum shelf life left, %"), "65");
    await waitFor(() =>
      expect(useFormGuardStore.getState().dirtyForm).toBe("The terms form"),
    );
    useFormGuardStore.getState().setDirtyForm(null);
  });

  it("picks standing-order products and names the net price in the customer's list currency", async () => {
    let askedCurrency: string | null = null;
    server.use(
      http.get("/api/v1/sales/partners/:id/held", () =>
        HttpResponse.json({
          places: [],
          location_id: null,
          lines: [],
          total_net: "0.00",
        }),
      ),
      http.get("/api/v1/sales/partners/:id/sales", () =>
        HttpResponse.json({
          month_sales: "240.00",
          owed_now: "240.00",
          last_order_id: null,
          orders: [],
        }),
      ),
      http.get("/api/v1/sales/partners/:id/terms", () =>
        HttpResponse.json({
          partner_id: PARTNER_ID,
          price_list_id: "66666666-6666-4666-8666-666666666666",
          payment_terms_days: 14,
          delivery_address: null,
          min_shelf_life_percent: null,
          standing_as_offer: false,
          version: 1,
          currency: "EUR",
        }),
      ),
      http.get("/api/v1/sales/partners/:id/standing-orders", () =>
        HttpResponse.json({ items: [] }),
      ),
      http.get("/api/v1/sales/products/search", ({ request }) => {
        askedCurrency = new URL(request.url).searchParams.get("currency");
        return HttpResponse.json({
          items: [
            {
              id: PRODUCT_ID,
              name: "Raspberry syrup",
              sku: "SYR-1",
              barcode: null,
              uom_id: null,
              price: "14.000000",
              price_source: "list_row",
              tax_rate: "23",
            },
          ],
          total: 1,
          offset: 0,
          limit: 10,
        });
      }),
    );
    const user = renderPage(
      <PartnerSales
        data={{ partner: { id: PARTNER_ID } } as SlotDataMap["partner_tab"]}
      />,
    );

    await screen.findByText("Payment: 14 days from shipment");
    const monthSales = screen.getByText("Confirmed orders this month");
    await waitFor(() =>
      expect(monthSales.parentElement).toHaveTextContent(/240\.00/),
    );
    expect(monthSales.parentElement).toHaveTextContent("PLN");
    await user.click(
      await screen.findByRole("button", { name: "New standing order" }),
    );
    const sheet = within(screen.getByRole("dialog"));
    await user.click(sheet.getByRole("combobox", { name: "Product" }));
    await user.type(
      sheet.getByRole("combobox", { name: "Name, code or barcode" }),
      "SYR-1",
    );
    const option = await sheet.findByRole("option", {
      name: /Raspberry syrup/,
    });
    expect(askedCurrency).toBe("EUR");
    expect(option).toHaveTextContent(/14[.,]00/);

    await user.click(sheet.getByRole("button", { name: "Add a service" }));
    const price = sheet.getByLabelText("Price before tax");
    expect(price.parentElement).toHaveTextContent("EUR");
  });
});

describe("a customer's terms that could not be read", () => {
  it("are not called absent, and open no blank form over them", async () => {
    let failing = true;
    server.use(
      http.get("/api/v1/sales/partners/:id/terms", () =>
        failing
          ? new HttpResponse(null, { status: 500 })
          : HttpResponse.json(null),
      ),
      http.get("/api/v1/sales/partners/:id/held", () =>
        HttpResponse.json({ places: [] }),
      ),
      http.get("/api/v1/sales/partners/:id/standing-orders", () =>
        HttpResponse.json(onePage([])),
      ),
      http.get("/api/v1/sales/partners/:id/sales", () =>
        HttpResponse.json({
          month_sales: "0",
          owed_now: "0",
          last_order_id: null,
          orders: [],
        }),
      ),
    );
    const user = renderPage(
      <PartnerSales
        data={{ partner: { id: PARTNER_ID } } as SlotDataMap["partner_tab"]}
      />,
    );

    const edit = await screen.findByRole("button", { name: "Edit" });
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByText("No standing terms yet.")).toBeNull();
    expect(edit).toBeDisabled();

    failing = false;
    await user.click(retry);

    expect(await screen.findByText("No standing terms yet.")).toBeVisible();
    expect(edit).toBeEnabled();
  });
});
