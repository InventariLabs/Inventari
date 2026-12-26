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
import { formatDate } from "@/utils/formatters";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";

import { OrderLinesEditor } from "../components/OrderLinesEditor";
import { UrgentField } from "../components/Urgent";
import {
  emptyLine,
  needsRunDay,
  payloadOf,
  type LineDraft,
} from "../lib/lines";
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
const RUN_ID = "88888888-8888-4888-8888-888888888888";

const run = {
  source_type: "run",
  source_id: RUN_ID,
  group_id: RUN_ID,
  number: "PR/7",
  day: "2026-11-20",
  free: "30.000",
};

const promise = {
  id: "99999999-9999-4999-8999-999999999999",
  line_id: LINE_ID,
  source_type: "run",
  source_id: RUN_ID,
  source_group_id: RUN_ID,
  source_number: "PR/7",
  quantity: "18.000",
  expected_date: "2026-11-22",
  status: "open",
  change: "moved",
  previous_date: "2026-11-20",
  missing: null,
};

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

function supplyIs(body: {
  available: string;
  dispatch_location_id?: string | null;
  unit?: string;
  sources: unknown[];
  can_plan_run: boolean;
}) {
  server.use(http.get("/api/v1/sales/supply", () => HttpResponse.json(body)));
}

function renderPage(element: React.ReactElement, route = "/", path?: string) {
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

/** One line of 30 raspberry syrups, as the editor holds it. */
function renderShortLine() {
  const seen: { lines: LineDraft[] } = { lines: [] };
  function Harness() {
    const [lines, setLines] = React.useState<LineDraft[]>(() => [
      {
        ...emptyLine(),
        product: {
          id: PRODUCT_ID,
          name: "Raspberry syrup",
          price: "10.000000",
          price_source: "base",
        },
        quantity: "30",
      },
    ]);
    seen.lines = lines;
    return (
      <OrderLinesEditor
        lines={lines}
        partnerId=""
        onChange={setLines}
        supply={{ dispatchLocationId: null }}
      />
    );
  }
  const user = renderPage(<Harness />);
  return { user, seen };
}

beforeEach(() => {
  signInWith(["sales:read", "sales:write"]);
  withModules("sales", "warehouse");
});

afterEach(() => {
  signOut();
});

describe("a short line being typed", () => {
  it("says what it is short of in the product's unit", async () => {
    supplyIs({
      available: "12.000",
      unit: "kg",
      sources: [run],
      can_plan_run: false,
    });
    renderShortLine();

    expect(
      await screen.findByText("12 kg available, 18 kg short."),
    ).toBeInTheDocument();
  });

  it.each([
    [
      null,
      "40 available now. How much is reserved depends on where you ship from.",
    ],
    ["shelf-1", "40 available now, 30 will be reserved."],
  ])(
    "promises a covered line only from a known place (%s)",
    async (place, text) => {
      supplyIs({
        available: "40.000",
        dispatch_location_id: place,
        sources: [],
        can_plan_run: false,
      });
      renderShortLine();

      expect(await screen.findByText(text)).toBeInTheDocument();
    },
  );

  it("offers part now and the rest from a dated source, only what is there, or a backorder", async () => {
    supplyIs({ available: "12.000", sources: [run], can_plan_run: true });
    const { user, seen } = renderShortLine();

    const part = await screen.findByRole("button", {
      name: `12 now, 18 from run PR/7, ${formatDate("2026-11-20")}`,
    });
    expect(screen.getByText("12 available, 18 short.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "18 waits for stock" }),
    ).toHaveAttribute("aria-pressed", "true");
    // A line with a source is not offered a run of its own.
    expect(
      screen.queryByRole("button", { name: /^Plan a run/ }),
    ).not.toBeInTheDocument();

    await user.click(part);
    expect(payloadOf(seen.lines[0]!)?.promise).toEqual({
      source_type: "run",
      source_id: RUN_ID,
      quantity: "18",
    });

    await user.click(screen.getByRole("button", { name: "Only 12" }));
    expect(payloadOf(seen.lines[0]!)).toMatchObject({ quantity: "12" });
    // The choice was made for 30, so it does not follow the new quantity.
    expect(payloadOf(seen.lines[0]!)?.promise).toBeUndefined();
  });

  it("offers to plan a run when nothing is on its way, and asks its day", async () => {
    supplyIs({ available: "0.000", sources: [], can_plan_run: true });
    const { user, seen } = renderShortLine();

    await user.click(
      await screen.findByRole("button", {
        name: "Plan a run for Raspberry syrup",
      }),
    );
    expect(needsRunDay(seen.lines)).toBe(true);

    await user.type(screen.getByLabelText("Day of the run"), "2026-11-21");
    expect(needsRunDay(seen.lines)).toBe(false);
    expect(payloadOf(seen.lines[0]!)?.promise).toEqual({
      source_type: "new_run",
      quantity: "30",
      day: "2026-11-21",
    });
  });

  it("offers no run where production cannot plan one", async () => {
    supplyIs({ available: "0.000", sources: [], can_plan_run: false });
    renderShortLine();

    expect(
      await screen.findByRole("button", { name: "30 waits for stock" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Plan a run/ }),
    ).not.toBeInTheDocument();
  });
});

describe("the urgent mark", () => {
  it("says they never take what another order's WZ holds", () => {
    renderPage(<UrgentField checked={false} onChange={() => undefined} />);
    expect(
      screen.getByText(
        /never take what another order's delivery already holds/i,
      ),
    ).toBeInTheDocument();
  });
});

describe("an order waiting for a source", () => {
  it("shows what moved, and promises what no source covers", async () => {
    let sent: unknown;
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          lines: [{ ...line, promises: [{ ...promise, quantity: "10.000" }] }],
        }),
      ),
      http.post(
        "/api/v1/sales/orders/:id/lines/:line/promises",
        async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json(order, { status: 201 });
        },
      ),
    );
    supplyIs({ available: "0.000", sources: [run], can_plan_run: false });
    const user = renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );

    expect(
      await screen.findByText(`10 from run PR/7, ${formatDate("2026-11-22")}`),
    ).toBeInTheDocument();
    expect(
      screen.getByText(`Moved: it was due ${formatDate("2026-11-20")}`),
    ).toBeInTheDocument();
    expect(screen.queryByText(/2026-11-2[02]/)).not.toBeInTheDocument();
    expect(screen.getByText("Urgent")).toBeInTheDocument();

    // 30 ordered, 12 on a WZ and 10 promised leave 8 without a source.
    await user.click(
      screen.getByRole("button", { name: "Find a source for 8" }),
    );
    await screen.findByLabelText("Where it comes from");
    expect(
      screen.getByRole("option", {
        name: `Run PR/7 · ${formatDate("2026-11-20")} · available 30`,
      }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Promise" }));
    await waitFor(() =>
      expect(sent).toEqual({
        version: 3,
        source_type: "run",
        source_id: RUN_ID,
        quantity: "8",
        day: null,
      }),
    );
  });

  it("says on Start what changed about it", async () => {
    server.use(
      http.get("/api/v1/sales/start", () =>
        HttpResponse.json({
          counts: {
            late: 0,
            ready_to_ship: 0,
            waiting_for_goods: 1,
            goods_arrived: 0,
            owed_now: "0.00",
            owed_orders: 0,
          },
          todo: [
            {
              order_id: ORDER_ID,
              number: "ZK/2026/0001",
              partner_name: "Cafe Rose",
              kind: "changed",
              promised_date: null,
              urgent: true,
              promises: [
                {
                  ...promise,
                  status: "lost",
                  change: "cancelled",
                  missing: "18.000",
                },
              ],
            },
          ],
          owed: [],
        }),
      ),
    );
    renderPage(<StartPage />);

    expect(
      await screen.findByText(
        "Cafe Rose: what the order waits for has changed",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("PR/7 was cancelled: 18 have no source"),
    ).toBeInTheDocument();
    expect(screen.getByText("Urgent")).toBeInTheDocument();
  });
});

const sentBackDocument = {
  document_id: "66666666-6666-4666-8666-666666666666",
  number: "WZ/2026/0001",
  status: "DRAFT",
  held_by: null,
  state: "sent_back",
};

describe("a line with nothing on its way and no run to plan", () => {
  const nothingComes = {
    available: "0.000",
    sources: [],
    can_plan_run: false,
  };
  const openSheet = async (canOrder: boolean) => {
    withModules("sales", "warehouse", "purchase_orders");
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({ ...order, can_order_from_supplier: canOrder }),
      ),
    );
    supplyIs(nothingComes);
    const user = renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    await user.click(
      await screen.findByRole("button", { name: "Find a source for 18" }),
    );
    const sheet = within(
      await screen.findByRole("dialog", {
        name: "Source for Raspberry syrup",
      }),
    );
    await sheet.findByText(/Nothing is on its way/);
    return { user, sheet };
  };

  it("orders the missing goods from a supplier in the sheet", async () => {
    signInWith(["sales:read", "sales:write", "purchase_orders:write"]);
    let sent: unknown;
    server.use(
      http.post(
        `/api/v1/sales/orders/:id/lines/${LINE_ID}/supplier-order`,
        async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json(order);
        },
      ),
    );
    const { user, sheet } = await openSheet(true);

    expect(
      sheet.queryByRole("button", { name: "Promise" }),
    ).not.toBeInTheDocument();
    await user.click(
      sheet.getByRole("button", { name: "Order 18 from a supplier" }),
    );

    await waitFor(() => expect(sent).toMatchObject({ version: 3 }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it.each([
    ["purchasing is off", false, ["purchase_orders:write"]],
    ["the reader may not buy", true, []],
  ])("only explains and closes when %s", async (_why, canOrder, extra) => {
    signInWith(["sales:read", "sales:write", ...extra]);
    const { sheet } = await openSheet(canOrder);

    expect(sheet.getByText(/The line keeps waiting/)).toBeInTheDocument();
    const names = sheet
      .getAllByRole("button")
      .map((button) => button.textContent || button.ariaLabel);
    expect(names).toEqual(["Close", "Close"]);
  });
});

describe("a line whose goods are on the shelf", () => {
  const renderLine = (goods_available: string) => {
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          can_order_from_supplier: true,
          lines: [
            {
              ...line,
              quantity_reserved: "0.000",
              reserve_state: "none",
              goods_available,
            },
          ],
        }),
      ),
    );
    withModules("sales", "warehouse", "purchase_orders");
    signInWith(["sales:read", "sales:write", "purchase_orders:write"]);
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
  };

  it("asks for no source and no supplier when all of them are there", async () => {
    renderLine("30.000");

    expect(await screen.findByText("In stock")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Find a source|supplier/ }),
    ).not.toBeInTheDocument();
  });

  it("asks only for the part the shelf lacks", async () => {
    renderLine("12.000");

    expect(
      await screen.findByRole("button", { name: "Find a source for 18" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Order 18 from a supplier")).toBeInTheDocument();
  });
});

describe("a line whose goods issue was sent back", () => {
  it("keeps its promise but shows no waiting badge or source button", async () => {
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          lines: [
            {
              ...line,
              quantity_reserved: "0.000",
              reserve_state: "none",
              quantity_sent_back: "30.000",
              promises: [{ ...promise, quantity: "10.000" }],
            },
          ],
          documents: [sentBackDocument],
        }),
      ),
    );
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );

    expect(
      await screen.findByText(
        "A goods issue for this order was sent back from approval. Confirm or cancel it before reserving goods again.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(`10 from run PR/7, ${formatDate("2026-11-22")}`),
    ).toBeInTheDocument();
    expect(screen.queryByText("Waiting for goods")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Find a source for / }),
    ).not.toBeInTheDocument();
  });

  it("keeps waiting and source buttons on lines the draft does not name", async () => {
    withModules("sales", "warehouse", "purchase_orders");
    signInWith(["sales:read", "sales:write", "purchase_orders:write"]);
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          can_order_from_supplier: true,
          lines: [
            {
              ...line,
              quantity: "100.000",
              quantity_reserved: "0.000",
              reserve_state: "none",
              quantity_sent_back: "100.000",
              promises: [],
            },
            {
              ...line,
              id: "55555555-5555-4555-8555-555555555556",
              line_number: 2,
              quantity: "40.000",
              quantity_reserved: "0.000",
              reserve_state: "none",
              quantity_sent_back: "0.000",
              promises: [],
            },
          ],
          documents: [sentBackDocument],
        }),
      ),
    );
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );

    expect(
      await screen.findByText(
        "A goods issue for this order was sent back from approval. Confirm or cancel it before reserving goods again.",
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Waiting for goods")).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Find a source for 40" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Order from a supplier: Raspberry syrup",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Order 40 from a supplier")).toBeInTheDocument();
  });

  it("keeps the source search for the rest of a partly held line", async () => {
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          lines: [
            {
              ...line,
              quantity: "500.000",
              quantity_reserved: "0.000",
              reserve_state: "none",
              quantity_sent_back: "70.000",
              promises: [],
            },
          ],
          documents: [sentBackDocument],
        }),
      ),
    );
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );

    expect(
      await screen.findByRole("button", { name: "Find a source for 430" }),
    ).toBeInTheDocument();
  });

  it("offers a supplier order and a source only for what the draft leaves uncovered", async () => {
    withModules("sales", "warehouse", "purchase_orders");
    signInWith(["sales:read", "sales:write", "purchase_orders:write"]);
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          can_order_from_supplier: true,
          lines: [
            {
              ...line,
              quantity: "500.000",
              quantity_reserved: "0.000",
              reserve_state: "none",
              quantity_sent_back: "100.000",
              promises: [],
            },
          ],
          documents: [sentBackDocument],
        }),
      ),
    );
    supplyIs({
      available: "0.000",
      sources: [{ ...run, free: "1000.000" }],
      can_plan_run: false,
    });
    const user = renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );

    expect(
      await screen.findByRole("button", { name: "Find a source for 400" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Order from a supplier: Raspberry syrup",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Order 400 from a supplier")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Find a source for 400" }),
    );
    expect(await screen.findByLabelText("Quantity")).toHaveValue("400");
  });

  it("shows the true state of lines held on another issue or handed over", async () => {
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          lines: [
            {
              ...line,
              quantity_reserved: "30.000",
              reserve_state: "full",
              quantity_sent_back: "0.000",
              promises: [],
            },
            {
              ...line,
              id: "55555555-5555-4555-8555-555555555556",
              line_number: 2,
              quantity: "20.000",
              quantity_shipped: "20.000",
              quantity_reserved: "0.000",
              reserve_state: "full",
              quantity_sent_back: "0.000",
              promises: [],
            },
          ],
          documents: [sentBackDocument],
        }),
      ),
    );
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );

    expect(
      await screen.findByText(
        "A goods issue for this order was sent back from approval. Confirm or cancel it before reserving goods again.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Ready to hand over")).toBeInTheDocument();
    expect(screen.getByText("Handed over")).toBeInTheDocument();
    expect(screen.queryByText("Reserved")).not.toBeInTheDocument();
    expect(screen.queryByText("Waiting for goods")).not.toBeInTheDocument();
  });
});
