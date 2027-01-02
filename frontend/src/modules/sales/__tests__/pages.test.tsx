import React from "react";
import {
  act,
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
import { toast } from "sonner";

import { serveLocations } from "@/test/serveLocations";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { onePage } from "@/test/mocks/page";
import { withLanguage } from "@/test/mocks/i18n";
import { formatDate } from "@/utils/formatters";
import { mockPhoneViewport } from "@/test/viewport";

import GuidePage from "../pages/GuidePage";
import ImportPage from "../pages/ImportPage";
import OrderDetailPage from "../pages/OrderDetailPage";
import OrdersPage from "../pages/OrdersPage";
import NewOrderPage from "../pages/NewOrderPage";
import PricesPage from "../pages/PricesPage";
import StartPage from "../pages/StartPage";
import { moduleRegistry } from "@/lib/moduleRegistry";
import "../module";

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
  rest_to_pay: "0.00",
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
  invoice_records: [],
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
};

function renderPage(
  element: React.ReactElement,
  route = "/sales",
  path?: string,
  { keepCache = false } = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  // The test setup empties the cache as a screen lets go of it; the app does not.
  if (keepCache) {
    queryClient.setDefaultOptions({
      queries: { retry: false, gcTime: Infinity },
    });
  }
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

const startWithActions = {
  ...start,
  counts: { ...start.counts, to_confirm: 1 },
  todo: [
    {
      order_id: ORDER_ID,
      number: "ZK/2026/045",
      partner_name: "Cafe Rose",
      kind: "confirm",
      line_count: 3,
      received_at: "2026-12-04T10:14:00Z",
      wanted_date: "2026-12-07",
      short_lines: ["Strawberry jam"],
    },
    ...start.todo,
  ],
  owed: [
    {
      order_id: ORDER_ID,
      number: "ZK/2026/0001",
      partner_name: "Cafe Rose",
      currency: "EUR",
      owed_now: "61.50",
      due_on: addDays(new Date(), 30).toISOString().slice(0, 10),
    },
  ],
};

describe("the start screen", () => {
  it("counts what waits and lists what a person has to do", async () => {
    renderPage(<StartPage />);
    expect(await screen.findByText("Owed now")).toBeInTheDocument();
    expect(screen.getByText("Ready to hand over")).toBeInTheDocument();
    expect(
      await screen.findByText(/Cafe Rose: the goods arrived/),
    ).toBeInTheDocument();
  });

  it("lists under Waiting for goods every order the tile counts, a partly reserved one too", async () => {
    server.use(
      http.get("/api/v1/sales/start", () =>
        HttpResponse.json({
          ...start,
          counts: { ...start.counts, waiting_for_goods: 2 },
          todo: [
            {
              order_id: ORDER_ID,
              number: "SO/2026/007",
              partner_name: "Cafe Rose",
              kind: "ready",
              promised_date: null,
              waiting: true,
            },
            {
              order_id: "77777777-7777-4777-8777-777777777777",
              number: "SO/2026/008",
              partner_name: "Cafe Lime",
              kind: "ready",
              promised_date: null,
              waiting: false,
            },
          ],
        }),
      ),
    );
    const user = renderPage(<StartPage />);
    expect(
      await screen.findByText(
        "Some of the goods are still missing; only what is reserved can ship.",
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Cafe (Rose|Lime): ready to ship/)).toHaveLength(
      2,
    );

    await user.selectOptions(
      screen.getByLabelText("Show"),
      "Waiting for goods",
    );
    expect(screen.getAllByText(/Cafe (Rose|Lime): ready to ship/)).toHaveLength(
      1,
    );
    expect(screen.getByText(/SO\/2026\/007/)).toBeInTheDocument();
  });

  it("lists under Late every order the tile counts, whatever its next step", async () => {
    server.use(
      http.get("/api/v1/sales/start", () =>
        HttpResponse.json({
          ...start,
          counts: { ...start.counts, late: 1, to_confirm: 1 },
          todo: [
            {
              order_id: "66666666-6666-4666-8666-666666666666",
              number: "SO/2026/006",
              partner_name: "Cafe Mint",
              kind: "confirm",
              promised_date: null,
              late: false,
            },
            {
              order_id: ORDER_ID,
              number: "SO/2026/007",
              partner_name: "Cafe Rose",
              kind: "arrived",
              promised_date: "2026-01-05",
              late: true,
            },
            {
              order_id: "77777777-7777-4777-8777-777777777777",
              number: "SO/2026/008",
              partner_name: "Cafe Lime",
              kind: "ready",
              promised_date: null,
              late: false,
            },
          ],
        }),
      ),
    );
    const user = renderPage(<StartPage />);
    const hint = /A customer's order reserves nothing/;
    expect(await screen.findByText(hint)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Show"), "Late");

    expect(screen.getByText(/SO\/2026\/007/)).toBeInTheDocument();
    expect(screen.queryByText(/SO\/2026\/00[68]/)).not.toBeInTheDocument();
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
  });

  const lateRows = {
    ...start,
    todo: [
      {
        order_id: ORDER_ID,
        number: "SO/2026/007",
        partner_name: "Cafe Rose",
        kind: "arrived",
        promised_date: "2026-01-05",
        late: true,
      },
      {
        order_id: "77777777-7777-4777-8777-777777777777",
        number: "SO/2026/008",
        partner_name: "Cafe Lime",
        kind: "late",
        promised_date: "2026-01-05",
        late: true,
      },
      {
        order_id: "66666666-6666-4666-8666-666666666666",
        number: "SO/2026/009",
        partner_name: "Cafe Mint",
        kind: "ready",
        promised_date: null,
        late: false,
      },
    ],
  };

  it.each(["desktop", "phone"])(
    "marks every late row once, whatever its next step, on a %s",
    async (screenSize) => {
      if (screenSize === "phone") mockPhoneViewport();
      server.use(
        http.get("/api/v1/sales/start", () => HttpResponse.json(lateRows)),
      );
      renderPage(<StartPage />);

      const rowOf = (who: string) =>
        screen.getByRole("link", { name: new RegExp(who) });
      await screen.findByRole("link", { name: /Cafe Rose/ });
      const marks = (who: string) =>
        within(rowOf(who)).queryAllByText("Late", { selector: "span" });
      expect(marks("Cafe Rose")).toHaveLength(1);
      expect(rowOf("Cafe Rose")).toHaveTextContent("Goods arrived");
      expect(marks("Cafe Lime")).toHaveLength(1);
      expect(marks("Cafe Mint")).toHaveLength(0);
    },
  );

  it("counts in the to-do heading the rows the filter shows", async () => {
    server.use(
      http.get("/api/v1/sales/start", () => HttpResponse.json(lateRows)),
    );
    const user = renderPage(<StartPage />);
    const heading = await screen.findByRole("heading", { name: /To do/ });
    expect(heading).toHaveTextContent("To do 3");

    await user.selectOptions(screen.getByLabelText("Show"), "Late");

    expect(heading).toHaveTextContent("To do 2");
  });

  it("keeps the to-do heading at the top of its card, level with the filter", async () => {
    renderPage(<StartPage />);
    const heading = await screen.findByRole("heading", { name: /To do/ });
    // The hint shares the heading's column, so the filter's height cannot
    // push the two apart.
    const column = heading.parentElement;
    expect(column).toContainElement(
      screen.getByText(/What waits for a person/),
    );
    expect(column?.parentElement).toHaveClass("items-start");
    expect(column?.parentElement).not.toHaveClass("items-end");
    expect(column).not.toContainElement(screen.getByLabelText("Show"));
  });

  it("prints the owed due date and the promised delivery in the reader's date format", async () => {
    const promisedDate = format(addDays(new Date(), 1), "yyyy-MM-dd");
    const dueDate = format(addDays(new Date(), 14), "yyyy-MM-dd");
    server.use(
      http.get("/api/v1/sales/start", () =>
        HttpResponse.json({
          ...start,
          todo: [
            {
              order_id: ORDER_ID,
              number: "ZK/2026/0001",
              partner_name: "Cafe Rose",
              kind: "arrived",
              promised_date: promisedDate,
            },
          ],
          owed: [
            {
              order_id: ORDER_ID,
              number: "ZK/2026/0001",
              partner_name: "Cafe Rose",
              owed_now: "240.00",
              due_on: dueDate,
              currency: "PLN",
            },
          ],
        }),
      ),
    );
    await withLanguage("pl", async () => {
      renderPage(<StartPage />);
      expect(
        await screen.findByText(new RegExp(`termin ${formatDate(dueDate)}`)),
      ).toBeInTheDocument();
      expect(
        screen.getByText(new RegExp(`obiecane na ${formatDate(promisedDate)}`)),
      ).toBeInTheDocument();
      expect(
        screen.queryByText(new RegExp(`${dueDate}|${promisedDate}`)),
      ).not.toBeInTheDocument();
    });
  });

  it("offers a writer the payment and confirmation actions on the Start rows", async () => {
    server.use(
      http.get("/api/v1/sales/start", () =>
        HttpResponse.json(startWithActions),
      ),
    );
    renderPage(<StartPage />);
    expect(await screen.findByText("Record payment")).toBeInTheDocument();
    expect(screen.getByText("Check and confirm")).toBeInTheDocument();
    expect(
      screen.getByText("Confirm the order from Cafe Rose — 3 lines"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Cafe Rose: the goods arrived, reserve what is there"),
    ).toBeInTheDocument();
  });

  it("invites a reader to no action on the owed and customer-order rows", async () => {
    signInWith(["sales:read"]);
    server.use(
      http.get("/api/v1/sales/start", () =>
        HttpResponse.json(startWithActions),
      ),
    );
    renderPage(<StartPage />);
    expect(
      await screen.findByText("You can view this, not change it"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Order from Cafe Rose — 3 lines"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Cafe Rose: the goods arrived"),
    ).toBeInTheDocument();
    expect(screen.getByText(/ZK\/2026\/045/)).toBeInTheDocument();
    expect(screen.queryByText("Record payment")).not.toBeInTheDocument();
    expect(screen.queryByText("Check and confirm")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Confirm the order from/),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/reserve what is there/)).not.toBeInTheDocument();
  });

  it("shows a reader with no orders a plain empty screen", async () => {
    signInWith(["sales:read"]);
    server.use(
      http.get("/api/v1/sales/start", () =>
        HttpResponse.json({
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
        }),
      ),
    );
    renderPage(<StartPage />);
    expect(
      await screen.findByText(
        "Orders and offers written by your team will appear here.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Write the first order or offer/),
    ).not.toBeInTheDocument();
  });
});

describe("the start screen with every order done", () => {
  it.each([
    ["a writer", ["sales:read", "sales:write"]],
    ["a reader", ["sales:read"]],
  ])("does not tell %s that there are no orders", async (_who, permissions) => {
    signInWith(permissions);
    server.use(
      http.get("/api/v1/sales/start", () =>
        HttpResponse.json({ ...start, todo: [], owed: [], has_orders: true }),
      ),
    );
    renderPage(<StartPage />);

    expect(
      await screen.findByText("Nothing to do right now"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("All your orders and offers are under Orders."),
    ).toBeInTheDocument();
    expect(screen.queryByText("No orders yet")).not.toBeInTheDocument();
  });
});

describe("the start screen's figures from md up", () => {
  it.each([
    { late: 0, toConfirm: 0, cells: 4 },
    { late: 2, toConfirm: 1, cells: 5 },
  ])(
    "draws one strip of $cells, with $late late",
    async ({ late, toConfirm, cells }) => {
      server.use(
        http.get("/api/v1/sales/start", () =>
          HttpResponse.json({
            ...start,
            counts: { ...start.counts, late, to_confirm: toConfirm },
          }),
        ),
      );
      renderPage(<StartPage />);

      const label = await screen.findByText("Late", { selector: "span" });
      const figure = label.nextElementSibling;
      expect(figure).toHaveTextContent(String(late));
      expect(figure).toHaveClass("text-xl");
      expect(figure).toHaveClass(late > 0 ? "text-on-danger" : "text-on");
      const strip = label.closest(".bg-border");
      expect(strip?.children).toHaveLength(cells);
      expect(strip).toHaveTextContent("Owed now");
      expect(strip).toHaveTextContent("Goods arrived: 1");
    },
  );
});

describe("the start screen on a phone", () => {
  function serve(data: object) {
    mockPhoneViewport();
    server.use(http.get("/api/v1/sales/start", () => HttpResponse.json(data)));
  }

  it("sets the figures in one strip, late in red only above zero", async () => {
    serve({ ...start, counts: { ...start.counts, late: 0 } });
    renderPage(<StartPage />);

    const late = await screen.findByText("Late", { selector: "span" });
    expect(late.nextElementSibling).toHaveTextContent("0");
    expect(late.nextElementSibling).not.toHaveClass("text-on-danger");
    expect(screen.getByText("Owed now", { selector: "span" })).toBeVisible();
    expect(screen.getByText("Goods arrived: 1")).toBeVisible();
  });

  it("draws an order to confirm as one row that opens it", async () => {
    serve(startWithActions);
    renderPage(<StartPage />);

    const row = await screen.findByRole("link", {
      name: /^Confirm the order from Cafe Rose/,
    });
    expect(row).toHaveAttribute("href", `/sales/orders/${ORDER_ID}`);
    expect(row).toHaveTextContent("ZK/2026/045 · 3 lines · ");
    expect(row).toHaveTextContent("To confirm");
    expect(row).toHaveTextContent("Less Strawberry jam free than asked");
    expect(screen.getByRole("combobox", { name: "Show" })).toBeVisible();
    expect(screen.getByText("Late", { selector: "span" })).toBeVisible();
    expect(
      screen.getByText("Late", { selector: "span" }).nextElementSibling,
    ).toHaveClass("text-on-danger");
  });

  it("keeps the create button beside the title and the rest in the menu", async () => {
    serve(start);
    const user = renderPage(<StartPage />);

    expect(screen.getByRole("button", { name: "New" })).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "How it works" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "More actions" }));

    const menu = screen.getByRole("dialog");
    for (const name of ["How it works", "Import orders"])
      expect(within(menu).getByRole("button", { name })).toBeVisible();
  });

  it("offers a reader the orders and nothing to write", async () => {
    signInWith(["sales:read"]);
    serve(startWithActions);
    renderPage(<StartPage />);

    expect(
      await screen.findByRole("link", { name: /^Order from Cafe Rose/ }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "New" }),
    ).not.toBeInTheDocument();
  });
});

describe("an order", () => {
  it("shows whose order it is on a phone, where the page header hides its subtitle", async () => {
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    expect(await screen.findByText("Cafe Rose")).toHaveClass("sm:hidden");
  });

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

  it("prints a price finer than a cent in full", async () => {
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          lines: [{ ...line, unit_price: "0.025" }],
        }),
      ),
    );
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );

    expect((await screen.findAllByText(/€0\.025/)).length).toBeGreaterThan(0);
  });

  it("says a sent-back WZ blocks reserving instead of offering reserve now", async () => {
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          lines: [
            {
              ...line,
              quantity_reserved: "0.000",
              reserve_state: "none",
              goods_available: "30.000",
            },
          ],
          documents: [
            {
              ...order.documents[0],
              status: "DRAFT",
              state: "sent_back",
            },
          ],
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
      screen.queryByRole("button", { name: "Reserve what is there now" }),
    ).not.toBeInTheDocument();
  });

  it("shows a line on the shelf as available before it is held", async () => {
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          shipping_state: "confirmed",
          lines: [
            {
              ...line,
              quantity_shipped: "0.000",
              quantity_reserved: "0.000",
              reserve_state: "none",
              fulfillment_state: "available",
              goods_available: "10.000",
            },
          ],
        }),
      ),
    );
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    expect(await screen.findByText("In stock")).toBeInTheDocument();
    expect(screen.queryByText("Waiting for goods")).not.toBeInTheDocument();
  });

  it("hands a pickup order over and shows the states the quantities say", async () => {
    const ready = {
      ...order,
      shipping_state: "ready",
      fulfillment: "pickup",
      lines: [
        {
          ...line,
          quantity: "1.000",
          unit: "pcs",
          quantity_shipped: "0.000",
          quantity_returned: "0.000",
          quantity_reserved: "1.000",
          reserve_state: "full",
          fulfillment_state: "ready",
          goods_available: null,
        },
      ],
      documents: [
        {
          ...order.documents[0],
          status: "CONFIRMED",
          state: "reserved",
        },
      ],
    };
    const shipped = {
      ...ready,
      shipping_state: "shipped",
      lines: [
        {
          ...ready.lines[0],
          quantity_shipped: "1.000",
          quantity_reserved: "0.000",
          reserve_state: "none",
          fulfillment_state: "handed_over",
        },
      ],
      documents: [
        {
          ...ready.documents[0],
          status: "COMPLETED",
          state: "shipped",
        },
      ],
    };
    let current = ready;
    let handed: unknown;
    server.use(
      http.get("/api/v1/sales/orders/:id", () => HttpResponse.json(current)),
      http.post("/api/v1/sales/orders/:id/handover", async ({ request }) => {
        handed = await request.json();
        current = shipped;
        return HttpResponse.json(current);
      }),
    );
    const user = renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    expect(
      (await screen.findAllByText("Ready for pickup")).length,
    ).toBeGreaterThanOrEqual(2);
    const lineRow = screen.getByText("Raspberry syrup").closest("li");
    expect(within(lineRow!).queryByText("Reserved")).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Hand over for pickup" }),
    );
    await waitFor(() => expect(handed).toEqual({ version: 3 }));
    expect(
      (await screen.findAllByText("Picked up")).length,
    ).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/picked up 1/)).toBeInTheDocument();
    expect(
      within(screen.getByText("Raspberry syrup").closest("li")!).queryByText(
        "Reserved",
      ),
    ).not.toBeInTheDocument();
  });

  it("prints the order's money and delivery dates in the reader's date format", async () => {
    const promisedDate = format(addDays(new Date(), 5), "yyyy-MM-dd");
    const dueDate = format(addDays(new Date(), 14), "yyyy-MM-dd");
    const paidDate = format(addDays(new Date(), -1), "yyyy-MM-dd");
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          promised_date: promisedDate,
          money: { ...money, due_on: dueDate },
          payments: [
            {
              id: "77777777-7777-4777-8777-777777777777",
              order_id: ORDER_ID,
              paid_on: paidDate,
              amount: "100.00",
              method: "cash",
              note: null,
              created_at: new Date().toISOString(),
            },
          ],
        }),
      ),
    );
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    expect(await screen.findByText(formatDate(dueDate))).toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`^${formatDate(paidDate)} · Cash`)),
    ).toBeInTheDocument();
    expect(screen.getByText(formatDate(promisedDate))).toBeInTheDocument();
    expect(
      screen.queryByText(new RegExp(`${promisedDate}|${dueDate}|${paidDate}`)),
    ).not.toBeInTheDocument();
  });

  it("puts each line's amount on the right edge, level with the totals", async () => {
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    const row = (await screen.findByText("Raspberry syrup")).closest("li");
    const amount = row?.querySelector(".ml-auto.w-28");
    expect(amount).not.toBeNull();
    expect(amount).toHaveTextContent(/123[.,]00/);
    expect(row?.lastElementChild).toBe(amount);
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

  it("asks before a line leaves the order and removes it only when told to", async () => {
    let removed = 0;
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          lines: [
            {
              ...line,
              quantity_shipped: "0.000",
              quantity_returned: "0.000",
            },
          ],
        }),
      ),
      http.delete("/api/v1/sales/orders/:id/lines/:lineId", () => {
        removed += 1;
        return HttpResponse.json(order);
      }),
    );
    const user = renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    await user.click(
      await screen.findByRole("button", {
        name: "Remove line Raspberry syrup",
      }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Remove Raspberry syrup from the order?");
    expect(removed).toBe(0);

    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(removed).toBe(1));
  });

  it("names the unit of a line's quantities and which of its amounts are net and gross", async () => {
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          lines: [{ ...line, unit: "kg", quantity_returned: "0.000" }],
        }),
      ),
    );
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    const row = (await screen.findByText("Raspberry syrup")).closest("li");
    expect(row).toHaveTextContent(/10 kg × .*10[.,]00 before tax/);
    expect(row).toHaveTextContent("shipped 5 kg, held 5 kg");
    expect(row).toHaveTextContent(/123[.,]00\s*With tax/);
  });

  it("offers no confirmation PDF for a cancelled order", async () => {
    const cancelled = {
      ...order,
      status: "CANCELLED",
      shipping_state: "cancelled",
    };
    server.use(
      http.get("/api/v1/sales/orders/:id", () => HttpResponse.json(cancelled)),
    );
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    await screen.findByText("Raspberry syrup");
    expect(
      screen.queryByRole("button", { name: "Download confirmation (PDF)" }),
    ).not.toBeInTheDocument();
  });

  it("gives a reader the confirmation beside the order's title", async () => {
    signInWith(["sales:read"]);
    let asked = 0;
    server.use(
      http.get("/api/v1/sales/orders/:id/pdf", () => {
        asked += 1;
        return new HttpResponse("%PDF-1.7");
      }),
    );
    const user = renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    const button = await screen.findByRole("button", {
      name: "Download confirmation (PDF)",
    });
    const invoice = screen.getByRole("heading", { name: "Invoice" });
    expect(invoice.compareDocumentPosition(button)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
    // What changes the order stays away from somebody who may only read.
    expect(
      screen.queryByRole("button", { name: "Edit details" }),
    ).not.toBeInTheDocument();

    await user.click(button);
    await waitFor(() => expect(asked).toBe(1));
  });

  it("offers no confirmation PDF for an offer nobody accepted yet", async () => {
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          status: "OFFER",
          shipping_state: "offer",
          documents: [],
          invoice_records: [],
        }),
      ),
    );
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    await screen.findByRole("button", { name: "Confirm" });
    expect(
      screen.queryByRole("button", { name: "Download confirmation (PDF)" }),
    ).not.toBeInTheDocument();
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

  it("links a missing customer tax ID refusal to the customer", async () => {
    const message =
      "Add the tax id of Kowalska or mark the customer as a private person before confirming — the warehouse document needs one of them";
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          status: "OFFER",
          shipping_state: "offer",
          documents: [],
        }),
      ),
      http.post("/api/v1/sales/orders/:id/confirm", () =>
        HttpResponse.json(
          { detail: { code: "SALES_TAX_ID_REQUIRED", message } },
          { status: 400 },
        ),
      ),
    );
    const user = renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    await user.click(await screen.findByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(message, {
        action: expect.objectContaining({ label: "Open the customer" }),
      }),
    );
  });

  it("offers the dispatch location when confirming is refused for it", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage"]);
    const saved: unknown[] = [];
    let confirms = 0;
    const requests = serveLocations([
      { id: "loc-main", name: "Main Warehouse" },
    ]);
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          status: "OFFER",
          shipping_state: "offer",
          documents: [],
        }),
      ),
      http.post("/api/v1/sales/orders/:id/confirm", () => {
        confirms += 1;
        if (confirms === 1) {
          return HttpResponse.json(
            {
              detail: {
                code: "SALES_NO_DISPATCH_LOCATION",
                message: "Choose where the goods are dispatched from",
              },
            },
            { status: 400 },
          );
        }
        return HttpResponse.json({
          ...order,
          status: "CONFIRMED",
          shipping_state: "confirmed",
        });
      }),
      http.put("/api/v1/sales/settings", async ({ request }) => {
        saved.push(await request.json());
        return HttpResponse.json({
          dispatch_location_id: "loc-main",
          default_dispatch_location_id: null,
        });
      }),
    );
    const user = renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    await user.click(await screen.findByRole("button", { name: "Confirm" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Goods ship from",
    });
    expect(
      within(dialog).getByText("Choose where the goods are dispatched from"),
    ).toBeInTheDocument();
    await user.click(
      within(dialog).getByRole("combobox", { name: "Goods ship from" }),
    );
    await user.click(
      await screen.findByRole("option", { name: /Main Warehouse/ }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(saved).toEqual([{ dispatch_location_id: "loc-main" }]),
    );
    await waitFor(() => expect(confirms).toBe(2));
    const offers = requests.filter((params) => !params.has("ids"));
    expect(offers.length).toBeGreaterThan(0);
    for (const params of offers) {
      expect(params.get("exclude_quarantine")).toBe("true");
      expect(params.has("exclude_held_back")).toBe(false);
    }
  });

  it("does not offer the dispatch choice to someone who cannot save it", async () => {
    const saved: unknown[] = [];
    const message = "Choose where the goods are dispatched from";
    serveLocations([{ id: "loc-main", name: "Main Warehouse" }]);
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          status: "OFFER",
          shipping_state: "offer",
          documents: [],
        }),
      ),
      http.post("/api/v1/sales/orders/:id/confirm", () =>
        HttpResponse.json(
          { detail: { code: "SALES_NO_DISPATCH_LOCATION", message } },
          { status: 400 },
        ),
      ),
      http.put("/api/v1/sales/settings", async ({ request }) => {
        saved.push(await request.json());
        return HttpResponse.json({
          dispatch_location_id: "loc-main",
          default_dispatch_location_id: null,
        });
      }),
    );
    const user = renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    await user.click(await screen.findByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(message, {
        description:
          "Ask someone who can manage sales to choose where goods ship from in Sales → Prices.",
      }),
    );
    expect(
      screen.queryByRole("dialog", { name: "Goods ship from" }),
    ).not.toBeInTheDocument();
    expect(saved).toEqual([]);
  });

  it("asks for a new date before confirming an expired offer", async () => {
    let sent: unknown;
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          status: "OFFER",
          shipping_state: "expired",
          valid_until: "2026-11-01",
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

    const sheet = await screen.findByRole("dialog", {
      name: "Confirm the offer",
    });
    expect(
      screen.getByText(`valid until ${formatDate("2026-11-01")}`),
    ).toBeInTheDocument();
    expect(
      within(sheet).getByText(
        new RegExp(`This offer was valid until ${formatDate("2026-11-01")}`),
      ),
    ).toBeInTheDocument();
    expect(within(sheet).queryByText(/2026-11-01/)).not.toBeInTheDocument();
    const newDate = addDays(new Date(), 30).toISOString().slice(0, 10);
    await user.type(within(sheet).getByLabelText("Offer valid until"), newDate);
    await user.click(within(sheet).getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(sent).toEqual({ version: 3, valid_until: newDate }),
    );
  });
});

describe("an order on a phone", () => {
  const open = async (changes: Record<string, unknown>) => {
    mockPhoneViewport();
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({ ...order, documents: [], ...changes }),
      ),
    );
    const user = renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
    // The header's actions arrive an effect after the order does.
    await waitFor(() =>
      expect(document.querySelector("[data-page-actions]")).not.toBeNull(),
    );
    return user;
  };
  const barLabels = async () =>
    within(await screen.findByRole("region", { name: "Actions" }))
      .getAllByRole("button")
      .map((button) => button.textContent);

  it.each([
    ["offer", "OFFER", ["Send by e-mail", "Confirm"]],
    ["awaiting", "AWAITING", ["Refuse the order", "Confirm"]],
  ])("holds the steps of a %s order in the bar", async (_, status, labels) => {
    await open({ status, shipping_state: status.toLowerCase() });
    expect(await barLabels()).toEqual(labels);
  });

  it("records the payment from the bar once nothing is left to hand over", async () => {
    await open({
      shipping_state: "shipped",
      lines: [{ ...line, quantity_reserved: "0.000" }],
      money: { ...money, owed_now: "61.50" },
    });
    expect(await barLabels()).toEqual(["Record a payment"]);
    // The button on the money card is the wide screen's.
    expect(
      screen
        .getAllByRole("button", { name: "Record a payment" })
        .filter((button) => !button.closest(".max-md\\:hidden")),
    ).toHaveLength(1);
  });

  it("has no bar when no step is due, and keeps the rest in the menu", async () => {
    const user = await open({
      shipping_state: "shipped",
      lines: [{ ...line, quantity_reserved: "0.000" }],
      money: { ...money, owed_now: "0.00" },
    });
    expect(
      screen.queryByRole("region", { name: "Actions" }),
    ).not.toBeInTheDocument();

    await user.click(
      (await screen.findAllByRole("button", { name: "More actions" }))[0],
    );
    const menu = within(screen.getByRole("dialog", { name: "More actions" }));
    for (const name of [
      "Edit details",
      "Send by e-mail",
      "Close the order",
      "Cancel the order",
    ]) {
      expect(menu.getByRole("button", { name })).toBeInTheDocument();
    }
  });
});

describe("a new order", () => {
  const KAWIARNIA = {
    id: "77777777-7777-4777-8777-777777777777",
    name: "Kawiarnia Lipowa",
    type: "customer",
    is_active: true,
  };
  const DELIKATESY = {
    id: PARTNER_ID,
    name: "Delikatesy Pod Zegarem",
    type: "customer",
    is_active: true,
  };
  const HIT = {
    id: PRODUCT_ID,
    name: "Raspberry syrup",
    sku: "SYR-1",
    barcode: null,
    uom_id: null,
    price: "11.500000",
    price_source: "base",
    tax_rate: "23",
  };

  it("explains which partners the customer picker lists when nobody matches", async () => {
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new",
      "/sales/orders/new",
    );

    await user.click(await screen.findByRole("combobox", { name: "Customer" }));
    await user.type(
      screen.getByRole("combobox", { name: "Search customers" }),
      "Kowalska",
    );

    expect(
      await screen.findByText(
        "No such customer — only active partners of type Customer or Supplier & Customer appear in this list.",
        {},
        { timeout: 3000 },
      ),
    ).toBeInTheDocument();
  });

  it("adds a new customer from the picker and writes the order for them", async () => {
    signInWith(["sales:read", "sales:write", "partners:write"]);
    const added: unknown[] = [];
    server.use(
      http.get("*/partners", () => HttpResponse.json(onePage([]))),
      http.get(`/api/v1/sales/partners/${PARTNER_ID}/terms`, () =>
        HttpResponse.json({ payment_terms_days: null, delivery_address: null }),
      ),
      http.get(`*/partners/${PARTNER_ID}`, () =>
        HttpResponse.json({ ...DELIKATESY, type: "CUSTOMER" }),
      ),
      http.post("*/partners", async ({ request }) => {
        added.push(await request.json());
        return HttpResponse.json(
          { ...DELIKATESY, type: "CUSTOMER" },
          { status: 201 },
        );
      }),
    );
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new",
      "/sales/orders/new",
    );

    const field = await screen.findByRole("combobox", { name: "Customer" });
    await user.click(field);
    expect(
      await screen.findByText(
        "No customers yet — only active partners of type Customer or Supplier & Customer appear in this list.",
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add customer" }));
    await user.type(
      screen.getByRole("textbox", { name: "Name" }),
      DELIKATESY.name,
    );
    await user.click(screen.getByTestId("partner-inline-create-submit"));

    await waitFor(() => expect(field).toHaveTextContent(DELIKATESY.name));
    expect(added).toEqual([
      {
        name: DELIKATESY.name,
        type: "CUSTOMER",
        tax_id: null,
        is_consumer: false,
      },
    ]);
    expect(
      screen.queryByRole("textbox", { name: "Name" }),
    ).not.toBeInTheDocument();
  });

  it("offers no new customer to who may not add partners", async () => {
    server.use(http.get("*/partners", () => HttpResponse.json(onePage([]))));
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new",
      "/sales/orders/new",
    );

    await user.click(await screen.findByRole("combobox", { name: "Customer" }));
    expect(await screen.findByText(/No customers yet/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add customer" }),
    ).not.toBeInTheDocument();
  });

  it("names the Partners module instead of an empty customer list when it is off", async () => {
    withModules("sales", "warehouse");
    renderPage(<NewOrderPage />, "/sales/orders/new", "/sales/orders/new");

    expect(
      await screen.findByText(/The Partners module is switched off/i),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Enable Partners" });
    expect(link).toHaveAttribute("href", "/apps?module=partners");
    expect(
      screen.queryByRole("combobox", { name: "Customer" }),
    ).not.toBeInTheDocument();
  });

  it("saves no line whose quantity has a thousands separator", async () => {
    server.use(
      http.get("/api/v1/partners", () =>
        HttpResponse.json(onePage([DELIKATESY])),
      ),
      http.get("/api/v1/partners/:id", () => HttpResponse.json(DELIKATESY)),
      http.get("/api/v1/sales/partners/:id/terms", () =>
        HttpResponse.json(null),
      ),
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(onePage([HIT])),
      ),
      http.get("/api/v1/sales/supply", () =>
        HttpResponse.json({
          available: "40.000",
          sources: [],
          can_plan_run: false,
        }),
      ),
    );
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new",
      "/sales/orders/new",
    );

    await user.click(await screen.findByRole("combobox", { name: "Customer" }));
    await user.click(
      await screen.findByRole("option", { name: /Delikatesy Pod Zegarem/ }),
    );
    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "SYR-1",
    );
    await user.click(await screen.findByRole("option", { name: /Raspberry/ }));
    const quantity = screen.getByRole("textbox", { name: "Quantity" });
    await user.clear(quantity);
    await user.type(quantity, "1,250");

    expect(quantity).toHaveAccessibleDescription(
      "Write the number like 1200.5, without a thousands separator.",
    );
    expect(
      screen.getByRole("button", { name: "Save and confirm" }),
    ).toBeDisabled();
  });

  it("links a missing customer tax ID refusal when saving and confirming", async () => {
    const message =
      "Add the tax id of Kowalska or mark the customer as a private person before confirming — the warehouse document needs one of them";
    server.use(
      http.get("/api/v1/partners", () =>
        HttpResponse.json(onePage([DELIKATESY])),
      ),
      http.get("/api/v1/partners/:id", () => HttpResponse.json(DELIKATESY)),
      http.get("/api/v1/sales/partners/:id/terms", () =>
        HttpResponse.json(null),
      ),
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(onePage([HIT])),
      ),
      http.get("/api/v1/sales/supply", () =>
        HttpResponse.json({
          available: "40.000",
          sources: [],
          can_plan_run: false,
        }),
      ),
      http.post("/api/v1/sales/orders", () =>
        HttpResponse.json(
          { detail: { code: "SALES_TAX_ID_REQUIRED", message } },
          { status: 400 },
        ),
      ),
    );
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new",
      "/sales/orders/new",
    );

    await user.click(await screen.findByRole("combobox", { name: "Customer" }));
    await user.click(
      await screen.findByRole("option", { name: /Delikatesy Pod Zegarem/ }),
    );
    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "SYR-1",
    );
    await user.click(await screen.findByRole("option", { name: /Raspberry/ }));
    await user.click(screen.getByRole("button", { name: "Save and confirm" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(message, {
        action: expect.objectContaining({ label: "Open the customer" }),
      }),
    );

    const action = vi
      .mocked(toast.error)
      .mock.calls.map(
        (call) => call[1] as { action?: { onClick: () => void } } | undefined,
      )
      .find((options) => options?.action)?.action;
    expect(action).toBeDefined();
    act(() => action!.onClick());

    expect(await screen.findByText("Unsaved changes")).toBeInTheDocument();
    expect(
      screen.getByText(
        "The order form: you have unsaved changes. Leave anyway?",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save and confirm", hidden: true }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save and confirm" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Customer" }),
    ).toHaveTextContent("Delikatesy Pod Zegarem");

    act(() => action!.onClick());
    await user.click(
      await screen.findByRole("button", { name: "Leave anyway" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Save and confirm" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("offers the dispatch location when saving and confirming needs one", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage"]);
    const saved: unknown[] = [];
    let orders = 0;
    serveLocations([{ id: "loc-main", name: "Main Warehouse" }]);
    server.use(
      http.get("/api/v1/partners", () =>
        HttpResponse.json(onePage([DELIKATESY])),
      ),
      http.get("/api/v1/partners/:id", () => HttpResponse.json(DELIKATESY)),
      http.get("/api/v1/sales/partners/:id/terms", () =>
        HttpResponse.json(null),
      ),
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(onePage([HIT])),
      ),
      http.get("/api/v1/sales/supply", () =>
        HttpResponse.json({
          available: "40.000",
          sources: [],
          can_plan_run: false,
        }),
      ),
      http.post("/api/v1/sales/orders", () => {
        orders += 1;
        if (orders === 1) {
          return HttpResponse.json(
            {
              detail: {
                code: "SALES_NO_DISPATCH_LOCATION",
                message: "Choose where the goods are dispatched from",
              },
            },
            { status: 400 },
          );
        }
        return HttpResponse.json({ ...order, status: "CONFIRMED" });
      }),
      http.put("/api/v1/sales/settings", async ({ request }) => {
        saved.push(await request.json());
        return HttpResponse.json({
          dispatch_location_id: "loc-main",
          default_dispatch_location_id: null,
        });
      }),
    );
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new",
      "/sales/orders/new",
    );

    await user.click(await screen.findByRole("combobox", { name: "Customer" }));
    await user.click(
      await screen.findByRole("option", { name: /Delikatesy Pod Zegarem/ }),
    );
    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "SYR-1",
    );
    await user.click(await screen.findByRole("option", { name: /Raspberry/ }));
    await user.click(screen.getByRole("button", { name: "Save and confirm" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Goods ship from",
    });
    await user.click(
      within(dialog).getByRole("combobox", { name: "Goods ship from" }),
    );
    await user.click(
      await screen.findByRole("option", { name: /Main Warehouse/ }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(saved).toEqual([{ dispatch_location_id: "loc-main" }]),
    );
    await waitFor(() => expect(orders).toBe(2));
  });

  it("tells a seller who cannot save the dispatch location who can choose it", async () => {
    const saved: unknown[] = [];
    const message = "Choose where the goods are dispatched from";
    server.use(
      http.get("/api/v1/partners", () =>
        HttpResponse.json(onePage([DELIKATESY])),
      ),
      http.get("/api/v1/partners/:id", () => HttpResponse.json(DELIKATESY)),
      http.get("/api/v1/sales/partners/:id/terms", () =>
        HttpResponse.json(null),
      ),
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(onePage([HIT])),
      ),
      http.get("/api/v1/sales/supply", () =>
        HttpResponse.json({
          available: "40.000",
          sources: [],
          can_plan_run: false,
        }),
      ),
      http.post("/api/v1/sales/orders", () =>
        HttpResponse.json(
          { detail: { code: "SALES_NO_DISPATCH_LOCATION", message } },
          { status: 400 },
        ),
      ),
      http.put("/api/v1/sales/settings", async ({ request }) => {
        saved.push(await request.json());
        return HttpResponse.json({
          dispatch_location_id: "loc-main",
          default_dispatch_location_id: null,
        });
      }),
    );
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new",
      "/sales/orders/new",
    );

    await user.click(await screen.findByRole("combobox", { name: "Customer" }));
    await user.click(
      await screen.findByRole("option", { name: /Delikatesy Pod Zegarem/ }),
    );
    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "SYR-1",
    );
    await user.click(await screen.findByRole("option", { name: /Raspberry/ }));
    await user.click(screen.getByRole("button", { name: "Save and confirm" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(message, {
        description:
          "Ask someone who can manage sales to choose where goods ship from in Sales → Prices.",
      }),
    );
    expect(
      screen.queryByRole("dialog", { name: "Goods ship from" }),
    ).not.toBeInTheDocument();
    expect(saved).toEqual([]);
  });

  it("refuses days to pay that are not a whole number", async () => {
    let sent = 0;
    server.use(
      http.get("/api/v1/partners", () =>
        HttpResponse.json(onePage([DELIKATESY])),
      ),
      http.get("/api/v1/partners/:id", () => HttpResponse.json(DELIKATESY)),
      http.get("/api/v1/sales/partners/:id/terms", () =>
        HttpResponse.json(null),
      ),
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(onePage([HIT])),
      ),
      http.get("/api/v1/sales/supply", () =>
        HttpResponse.json({
          available: "40.000",
          sources: [],
          can_plan_run: false,
        }),
      ),
      http.post("/api/v1/sales/orders", () => {
        sent += 1;
        return HttpResponse.json(order);
      }),
    );
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new",
      "/sales/orders/new",
    );

    await user.click(await screen.findByRole("combobox", { name: "Customer" }));
    await user.click(
      await screen.findByRole("option", { name: /Delikatesy Pod Zegarem/ }),
    );
    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "SYR-1",
    );
    await user.click(await screen.findByRole("option", { name: /Raspberry/ }));

    await user.type(screen.getByLabelText("Days to pay"), "14 dni");
    expect(
      screen.getAllByText("A whole number from 0 to 365").length,
    ).toBeGreaterThan(0);
    const save = screen.getByRole("button", { name: "Save and confirm" });
    expect(save).toBeDisabled();
    await user.click(save);
    expect(sent).toBe(0);
  });

  it("saves the customer the sheet shows, not one picked before", async () => {
    let sent: { partner_id?: string; lines?: Array<{ quantity?: string }> } =
      {};
    server.use(
      http.get("/api/v1/partners", () =>
        HttpResponse.json(onePage([KAWIARNIA, DELIKATESY])),
      ),
      http.get("/api/v1/partners/:id", ({ params }) =>
        HttpResponse.json(params.id === DELIKATESY.id ? DELIKATESY : KAWIARNIA),
      ),
      http.get("/api/v1/sales/partners/:id/terms", () =>
        HttpResponse.json(null),
      ),
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(onePage([HIT])),
      ),
      http.get("/api/v1/sales/supply", () =>
        HttpResponse.json({
          available: "40.000",
          sources: [],
          can_plan_run: false,
        }),
      ),
      http.post("/api/v1/sales/orders", async ({ request }) => {
        sent = (await request.json()) as typeof sent;
        return HttpResponse.json({
          ...order,
          status: "CONFIRMED",
          partner_id: sent.partner_id,
        });
      }),
    );
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new",
      "/sales/orders/new",
    );

    const customer = await screen.findByRole("combobox", { name: "Customer" });
    await user.click(customer);
    await user.type(
      screen.getByRole("combobox", { name: "Search customers" }),
      "Delikatesy",
    );
    await user.click(
      await screen.findByRole("option", { name: /Delikatesy Pod Zegarem/ }),
    );
    await waitFor(() =>
      expect(customer).toHaveTextContent("Delikatesy Pod Zegarem"),
    );

    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "SYR-1",
    );
    await user.click(await screen.findByRole("option", { name: /Raspberry/ }));
    const quantity = screen.getByLabelText("Quantity");
    await waitFor(() => expect(quantity).toHaveFocus());
    await user.keyboard("2");

    await user.click(screen.getByRole("button", { name: "Save and confirm" }));
    await waitFor(() =>
      expect(sent).toMatchObject({
        partner_id: DELIKATESY.id,
        lines: [{ quantity: "2" }],
      }),
    );
  });

  it("keeps the customer it is saving while the save is in flight", async () => {
    let sent: { partner_id?: string } = {};
    let answer!: () => void;
    const landed = new Promise<void>((resolve) => {
      answer = resolve;
    });
    server.use(
      http.get("/api/v1/partners", ({ request }) => {
        const search =
          new URL(request.url).searchParams.get("search")?.toLowerCase() ?? "";
        return HttpResponse.json(
          onePage(
            [KAWIARNIA, DELIKATESY].filter((partner) =>
              partner.name.toLowerCase().includes(search),
            ),
          ),
        );
      }),
      http.get("/api/v1/partners/:id", ({ params }) =>
        HttpResponse.json(params.id === DELIKATESY.id ? DELIKATESY : KAWIARNIA),
      ),
      http.get("/api/v1/sales/partners/:id/terms", () =>
        HttpResponse.json(null),
      ),
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(onePage([HIT])),
      ),
      http.get("/api/v1/sales/supply", () =>
        HttpResponse.json({
          available: "40.000",
          sources: [],
          can_plan_run: false,
        }),
      ),
      http.post("/api/v1/sales/orders", async ({ request }) => {
        sent = (await request.json()) as typeof sent;
        await landed;
        return HttpResponse.json({
          ...order,
          status: "CONFIRMED",
          partner_id: sent.partner_id,
        });
      }),
    );
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new",
      "/sales/orders/new",
    );

    const customer = await screen.findByRole("combobox", { name: "Customer" });
    await user.click(customer);
    await user.type(
      screen.getByRole("combobox", { name: "Search customers" }),
      "Kawiarnia",
    );
    await user.click(
      await screen.findByRole("option", { name: /Kawiarnia Lipowa/ }),
    );
    await waitFor(() => expect(customer).toHaveTextContent("Kawiarnia Lipowa"));

    await user.click(customer);
    await user.type(
      screen.getByRole("combobox", { name: "Search customers" }),
      "Delikatesy",
    );
    await user.click(
      await screen.findByRole("option", { name: /Delikatesy Pod Zegarem/ }),
    );
    await waitFor(() =>
      expect(customer).toHaveTextContent("Delikatesy Pod Zegarem"),
    );

    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "SYR-1",
    );
    await user.click(await screen.findByRole("option", { name: /Raspberry/ }));
    await waitFor(() =>
      expect(screen.getByLabelText("Quantity")).toHaveFocus(),
    );
    await user.keyboard("2");

    await user.click(screen.getByRole("button", { name: "Save and confirm" }));
    // The order being written has Delikatesy; the sheet cannot be changed to
    // show another customer before the answer lands.
    expect(customer).toBeDisabled();
    expect(customer).toHaveTextContent("Delikatesy Pod Zegarem");
    answer();
    await waitFor(() =>
      expect(sent).toMatchObject({ partner_id: DELIKATESY.id }),
    );
  });

  it("asks for a net price in the order's currency instead of refusing it", async () => {
    let sent: {
      partner_id?: string;
      currency?: string;
      exchange_rate?: string;
      lines?: Array<{ product_template_id?: string; unit_price?: string }>;
    } = {};
    let askedCurrency: string | null = null;
    server.use(
      http.get("/api/v1/partners", () =>
        HttpResponse.json(onePage([DELIKATESY])),
      ),
      http.get("/api/v1/partners/:id", () => HttpResponse.json(DELIKATESY)),
      http.get("/api/v1/sales/partners/:id/terms", () =>
        HttpResponse.json(null),
      ),
      http.get("/api/v1/sales/rate", () =>
        HttpResponse.json({ exchange_rate: "4.25" }),
      ),
      http.get("/api/v1/sales/products/search", ({ request }) => {
        askedCurrency = new URL(request.url).searchParams.get("currency");
        return HttpResponse.json(
          onePage([
            {
              ...HIT,
              price: askedCurrency === "EUR" ? null : HIT.price,
            },
          ]),
        );
      }),
      http.get("/api/v1/sales/supply", () =>
        HttpResponse.json({
          available: "40.000",
          sources: [],
          can_plan_run: false,
        }),
      ),
      http.post("/api/v1/sales/orders", async ({ request }) => {
        sent = (await request.json()) as typeof sent;
        return HttpResponse.json({
          ...order,
          status: "OFFER",
          partner_id: sent.partner_id,
          currency: "EUR",
        });
      }),
    );
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new",
      "/sales/orders/new",
    );

    const customer = await screen.findByRole("combobox", { name: "Customer" });
    await user.click(customer);
    await user.click(
      await screen.findByRole("option", { name: /Delikatesy Pod Zegarem/ }),
    );

    await user.selectOptions(screen.getByLabelText("Currency"), "EUR");
    const rate = await screen.findByLabelText("Rate");
    await waitFor(() => expect(rate).toHaveValue("4.25"));

    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "SYR-1",
    );
    await user.click(await screen.findByRole("option", { name: /Raspberry/ }));
    await waitFor(() =>
      expect(screen.getByLabelText("Quantity")).toHaveFocus(),
    );
    await user.keyboard("2");

    // A base price in the organization's currency does not price the euro
    // order, so the line takes one typed here and the offer can be saved.
    const price = await screen.findByLabelText("Price before tax");
    await user.type(price, "12.50");
    await user.click(screen.getByRole("button", { name: "Save and confirm" }));

    await waitFor(() =>
      expect(sent).toMatchObject({
        partner_id: DELIKATESY.id,
        currency: "EUR",
        exchange_rate: "4.25",
        lines: [
          {
            product_template_id: PRODUCT_ID,
            unit_price: "12.50",
          },
        ],
      }),
    );
    expect(askedCurrency).toBe("EUR");
  });

  it("offers pickup and delivery, starting a typed order at pickup", async () => {
    let sent: { fulfillment?: string } = {};
    server.use(
      http.get("/api/v1/partners", () =>
        HttpResponse.json(onePage([DELIKATESY])),
      ),
      http.get("/api/v1/partners/:id", () => HttpResponse.json(DELIKATESY)),
      http.get("/api/v1/sales/partners/:id/terms", () =>
        HttpResponse.json(null),
      ),
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(onePage([HIT])),
      ),
      http.get("/api/v1/sales/supply", () =>
        HttpResponse.json({
          available: "40.000",
          sources: [],
          can_plan_run: false,
        }),
      ),
      http.post("/api/v1/sales/orders", async ({ request }) => {
        sent = (await request.json()) as typeof sent;
        return HttpResponse.json({
          ...order,
          status: "CONFIRMED",
          partner_id: DELIKATESY.id,
        });
      }),
    );
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new",
      "/sales/orders/new",
    );

    const fulfillment = await screen.findByLabelText("Hand-over");
    expect(fulfillment).toHaveValue("pickup");
    expect(within(fulfillment).getByText("Pickup in person")).toBeVisible();
    expect(within(fulfillment).getByText("Delivery")).toBeVisible();

    await user.click(screen.getByRole("combobox", { name: "Customer" }));
    await user.click(
      await screen.findByRole("option", { name: /Delikatesy Pod Zegarem/ }),
    );
    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "SYR-1",
    );
    await user.click(await screen.findByRole("option", { name: /Raspberry/ }));
    await user.selectOptions(fulfillment, "delivery");
    await user.click(screen.getByRole("button", { name: "Save and confirm" }));

    await waitFor(() =>
      expect(sent).toMatchObject({
        partner_id: DELIKATESY.id,
        fulfillment: "delivery",
      }),
    );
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
        source_name: null,
        tax_rate: "23",
        version: 1,
      },
    ],
    total: 1,
    offset: 0,
    limit: 50,
  };
  const CUSTOMER = {
    id: PARTNER_ID,
    name: "Delikatesy Pod Zegarem",
    type: "customer",
    is_active: true,
  };

  it("pages past the first hundred products and shows how many there are", async () => {
    const offsets: string[] = [];
    server.use(
      http.get("/api/v1/sales/prices", ({ request }) => {
        const params = new URL(request.url).searchParams;
        const offset = Number(params.get("offset") ?? "0");
        offsets.push(String(offset));
        return HttpResponse.json({
          ...prices,
          items:
            offset === 0
              ? [{ ...prices.items[0] }]
              : [
                  {
                    ...prices.items[0],
                    product_template_id: "22222222-2222-4222-8222-222222222222",
                    name: "Vanilla Sugar",
                  },
                ],
          total: 101,
          offset,
          limit: 100,
          has_more: offset === 0,
        });
      }),
    );
    const user = renderPage(<PricesPage />, "/sales/prices");
    expect(await screen.findByText("Raspberry syrup")).toBeInTheDocument();
    expect(screen.getByText("101")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("Vanilla Sugar")).toBeInTheDocument();
    expect(offsets).toContain("100");
  });

  it("prints the whole price list, not only the page on screen", async () => {
    const printed: string[] = [];
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {
      printed.push(
        document.querySelector('[data-testid="prices-print"]')?.textContent ??
          "",
      );
    });
    const rows = [
      { ...prices.items[0] },
      {
        ...prices.items[0],
        product_template_id: "22222222-2222-4222-8222-222222222222",
        name: "Vanilla Sugar",
      },
    ];
    server.use(
      http.get("/api/v1/sales/prices", ({ request }) => {
        const params = new URL(request.url).searchParams;
        const offset = Number(params.get("offset") ?? "0");
        const items = offset === 0 ? [rows[0]] : offset === 1 ? [rows[1]] : [];
        return HttpResponse.json({
          ...prices,
          items,
          total: 2,
          offset,
          limit: Number(params.get("limit") ?? "100"),
          has_more: offset === 0,
        });
      }),
    );
    try {
      const user = renderPage(<PricesPage />, "/sales/prices");
      expect(await screen.findByText("Raspberry syrup")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Print" }));
      await waitFor(() => expect(printed.length).toBeGreaterThan(0));
      expect(printed[printed.length - 1]).toContain("Vanilla Sugar");
    } finally {
      printSpy.mockRestore();
    }
  });

  it("says a search matched nothing instead of calling the catalogue empty", async () => {
    server.use(
      http.get("/api/v1/sales/prices", ({ request }) => {
        const q = new URL(request.url).searchParams.get("q");
        return HttpResponse.json(
          q ? { ...prices, items: [], total: 0 } : prices,
        );
      }),
    );
    const user = renderPage(<PricesPage />, "/sales/prices");
    expect(await screen.findByText("Raspberry syrup")).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText("Search products"), "Vanila");
    expect(await screen.findByText("No products match")).toBeInTheDocument();
    expect(
      screen.queryByText("Add products in the catalogue first."),
    ).not.toBeInTheDocument();
  });

  async function pickCustomer(user: ReturnType<typeof renderPage>) {
    await user.selectOptions(screen.getByLabelText("Show"), "customer");
    const customer = await screen.findByRole("combobox", { name: "Customer" });
    await user.click(customer);
    await user.type(
      screen.getByRole("combobox", { name: "Search customers" }),
      "Delikatesy",
    );
    await user.click(
      await screen.findByRole("option", { name: /Delikatesy Pod Zegarem/ }),
    );
  }

  it("names the Partners module instead of an empty customer list when it is off", async () => {
    withModules("sales", "warehouse");
    server.use(
      http.get("/api/v1/sales/prices", () => HttpResponse.json(prices)),
    );
    const user = renderPage(<PricesPage />, "/sales/prices");
    await user.selectOptions(screen.getByLabelText("Show"), "customer");

    expect(
      await screen.findByText(/The Partners module is switched off/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Customer" }),
    ).not.toBeInTheDocument();
  });

  it("says why a writer without the manage right cannot change prices or settings", async () => {
    server.use(
      http.get("/api/v1/sales/prices", () => HttpResponse.json(prices)),
    );
    renderPage(<PricesPage />, "/sales/prices");

    const note = await screen.findByRole("note");
    expect(note).toHaveTextContent("You can use this, not reconfigure it");
    expect(note).not.toHaveTextContent("You can view this, not change it");
  });

  it("puts the dispatch setting above the products, where it is seen", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage"]);
    server.use(
      http.get("/api/v1/sales/prices", () => HttpResponse.json(prices)),
      http.get("/api/v1/sales/settings", () =>
        HttpResponse.json({
          dispatch_location_id: null,
          default_dispatch_location_id: null,
        }),
      ),
    );
    renderPage(<PricesPage />, "/sales/prices");

    const product = await screen.findByText("Raspberry syrup");
    const setting = screen.getByRole("heading", {
      name: "Where orders ship from",
    });
    expect(
      setting.compareDocumentPosition(product) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  describe("saving without a button", () => {
    const withUndo = expect.objectContaining({
      action: expect.objectContaining({ label: "Undo" }),
    });

    beforeEach(() => {
      signInWith(["sales:read", "sales:write", "sales:manage"]);
      vi.mocked(toast.success).mockClear();
      vi.mocked(toast.error).mockClear();
      server.use(
        http.get("/api/v1/sales/prices", () => HttpResponse.json(prices)),
        http.get("/api/v1/sales/settings", () =>
          HttpResponse.json({
            dispatch_location_id: null,
            default_dispatch_location_id: null,
          }),
        ),
      );
    });

    async function retypePrice(
      user: ReturnType<typeof renderPage>,
      text: string,
    ) {
      const field = await screen.findByRole("textbox", {
        name: "Price of Raspberry syrup",
      });
      await user.clear(field);
      if (text) await user.type(field, text);
      await user.tab();
    }

    it.each([
      [
        "12.50",
        "Price of Raspberry syrup saved: PLN\u00a012.50 (was PLN\u00a011.50)",
      ],
      ["", "Price of Raspberry syrup removed"],
    ])("says what happened to a price left as %j", async (text, said) => {
      server.use(
        http.put("/api/v1/sales/prices/base/:id", () => HttpResponse.json({})),
        http.delete(
          "/api/v1/sales/prices/base/:id",
          () => new HttpResponse(null, { status: 204 }),
        ),
      );
      const user = renderPage(<PricesPage />, "/sales/prices");
      await retypePrice(user, text);
      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith(said, withUndo),
      );
    });

    describe("typing into a filled price", () => {
      function recordSaves() {
        const sent: unknown[] = [];
        server.use(
          http.put("/api/v1/sales/prices/base/:id", async ({ request }) => {
            sent.push(await request.json());
            return HttpResponse.json({ price: "9", version: 2 });
          }),
        );
        return sent;
      }

      const selected = (field: HTMLInputElement) =>
        field.value.slice(field.selectionStart!, field.selectionEnd!);

      it("replaces the old price once the box has the focus", async () => {
        const sent = recordSaves();
        const user = renderPage(<PricesPage />, "/sales/prices");
        const field = await screen.findByLabelText<HTMLInputElement>(
          "Price of Raspberry syrup",
        );
        await waitFor(() => expect(field).toHaveValue("PLN\u00a011.50"));
        // Focus alone: user-event's Tab selects the text by itself afterwards.
        act(() => field.focus());
        expect(selected(field)).toBe("11.50");
        await user.keyboard("9{Enter}");
        await waitFor(() => expect(sent).toEqual([{ price: "9", version: 1 }]));
      });

      it("replaces the old price after the first click, and a second click sets the caret", async () => {
        const sent = recordSaves();
        const user = renderPage(<PricesPage />, "/sales/prices");
        const field = await screen.findByLabelText<HTMLInputElement>(
          "Price of Raspberry syrup",
        );
        await user.click(field);
        expect(selected(field)).toBe("11.50");
        await user.click(field);
        expect(field.selectionStart).toBe(field.selectionEnd);
        await user.tab();
        await user.click(field);
        await user.keyboard("9{Enter}");
        await waitFor(() => expect(sent).toEqual([{ price: "9", version: 1 }]));
      });
    });

    describe("undoing it from the message", () => {
      type Stored = { price: string; source: string; version: number | null };

      /** A server that keeps one price and its version, and lists what it was sent. */
      function keepOnePrice(start: Stored | null, fallback?: Stored) {
        const calls: string[] = [];
        let stored = start;
        const conflict = () =>
          HttpResponse.json({ detail: "Priced meanwhile" }, { status: 409 });
        server.use(
          http.get("/api/v1/partners", () =>
            HttpResponse.json(onePage([CUSTOMER])),
          ),
          http.get("/api/v1/partners/:id", () => HttpResponse.json(CUSTOMER)),
          http.get("/api/v1/sales/prices", () => {
            const line = stored ?? fallback;
            return HttpResponse.json({
              ...prices,
              items: [
                {
                  ...prices.items[0],
                  price: line?.price ?? null,
                  source: line?.source ?? null,
                  version: line?.version ?? null,
                },
              ],
            });
          }),
          http.put("/api/v1/sales/prices/*", async ({ request }) => {
            const body = (await request.json()) as {
              price: string;
              version?: number;
            };
            calls.push(`put ${body.price} over ${body.version ?? "none"}`);
            if ((stored?.version ?? undefined) !== body.version)
              return conflict();
            stored = {
              price: body.price,
              source: fallback ? "customer" : "base",
              version: (stored?.version ?? 0) + 1,
            };
            return HttpResponse.json({
              price: stored.price,
              version: stored.version,
            });
          }),
          http.delete("/api/v1/sales/prices/*", ({ request }) => {
            const version = new URL(request.url).searchParams.get("version");
            calls.push(`delete ${version ?? "any"}`);
            if (stored && String(stored.version) !== version) return conflict();
            stored = null;
            return new HttpResponse(null, { status: 204 });
          }),
        );
        return {
          calls,
          changeElsewhere: () => {
            stored = { price: "20", source: "base", version: 7 };
          },
        };
      }

      async function pressUndo(said: string) {
        await waitFor(() =>
          expect(toast.success).toHaveBeenLastCalledWith(said, withUndo),
        );
        const [, options] = vi.mocked(toast.success).mock.lastCall as [
          string,
          { action: { onClick: () => void } }?,
        ];
        options?.action.onClick();
      }

      const BASE = { price: "11.500000", source: "base", version: 1 };

      it("puts the old price back over the one just saved", async () => {
        const { calls } = keepOnePrice(BASE);
        const user = renderPage(<PricesPage />, "/sales/prices");
        await retypePrice(user, "9");
        await pressUndo(
          "Price of Raspberry syrup saved: PLN\u00a09.00 (was PLN\u00a011.50)",
        );
        await waitFor(() =>
          expect(toast.success).toHaveBeenLastCalledWith(
            "Price of Raspberry syrup saved: PLN\u00a011.50",
          ),
        );
        expect(calls).toEqual(["put 9 over 1", "put 11.500000 over 2"]);
        await waitFor(() =>
          expect(screen.getByLabelText("Price of Raspberry syrup")).toHaveValue(
            "PLN\u00a011.50",
          ),
        );
      });

      it("removes a first price, naming no old one", async () => {
        const { calls } = keepOnePrice(null);
        const user = renderPage(<PricesPage />, "/sales/prices");
        await retypePrice(user, "9");
        await pressUndo("Price of Raspberry syrup saved: PLN\u00a09.00");
        await waitFor(() =>
          expect(toast.success).toHaveBeenLastCalledWith(
            "Price of Raspberry syrup removed",
          ),
        );
        expect(calls).toEqual(["put 9 over none", "delete 1"]);
      });

      it("brings back a price removed by clearing its box", async () => {
        const { calls } = keepOnePrice(BASE);
        const user = renderPage(<PricesPage />, "/sales/prices");
        await retypePrice(user, "");
        await pressUndo("Price of Raspberry syrup removed");
        await waitFor(() =>
          expect(toast.success).toHaveBeenLastCalledWith(
            "Price of Raspberry syrup saved: PLN\u00a011.50",
          ),
        );
        expect(calls).toEqual(["delete 1", "put 11.500000 over none"]);
      });

      it("gives a customer the list's price back, not a copy of it", async () => {
        const { calls } = keepOnePrice(null, {
          price: "10.350000",
          source: "list_rule",
          version: null,
        });
        const user = renderPage(<PricesPage />, "/sales/prices");
        await pickCustomer(user);
        await retypePrice(user, "9");
        await pressUndo(
          "Price of Raspberry syrup saved: PLN\u00a09.00 (was PLN\u00a010.35)",
        );
        await waitFor(() =>
          expect(calls).toEqual(["put 9 over none", "delete 1"]),
        );
      });

      it.each([
        ["an old price", BASE, /\(was/],
        ["no price", null, /9\.00$/],
      ])(
        "leaves a price someone set meanwhile over %s and says so",
        async (_name, start, said) => {
          const { calls, changeElsewhere } = keepOnePrice(start);
          const user = renderPage(<PricesPage />, "/sales/prices");
          await retypePrice(user, "9");
          await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
          changeElsewhere();
          await pressUndo(expect.stringMatching(said));
          await waitFor(() =>
            expect(toast.error).toHaveBeenCalledWith("Priced meanwhile"),
          );
          expect(calls).toHaveLength(2);
          expect(toast.success).toHaveBeenCalledTimes(1);
        },
      );
    });

    it("says why a price was refused, and nothing about saving it", async () => {
      server.use(
        http.put("/api/v1/sales/prices/base/:id", () =>
          HttpResponse.json({ detail: "Too high" }, { status: 422 }),
        ),
      );
      const user = renderPage(<PricesPage />, "/sales/prices");
      await retypePrice(user, "12.50");
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Too high"));
      expect(toast.success).not.toHaveBeenCalled();
    });

    it.each(["base", "customer"])(
      "says which typed %s price it could not read, and sends nothing",
      async (scope) => {
        const sent: string[] = [];
        server.use(
          http.get("/api/v1/partners", () =>
            HttpResponse.json(onePage([CUSTOMER])),
          ),
          http.get("/api/v1/partners/:id", () => HttpResponse.json(CUSTOMER)),
          http.put("/api/v1/sales/prices/*", ({ request }) => {
            sent.push(request.url);
            return HttpResponse.json({});
          }),
        );
        const user = renderPage(<PricesPage />, "/sales/prices");
        if (scope === "customer") await pickCustomer(user);
        const field = await screen.findByLabelText("Price of Raspberry syrup");
        await waitFor(() => expect(field).toHaveValue("PLN\u00a011.50"));

        for (const text of ["1 200", "abc", "1,200.50", "1,250"]) {
          await retypePrice(user, text);
          await waitFor(() =>
            expect(toast.error).toHaveBeenLastCalledWith(
              `Price of Raspberry syrup not saved: could not read “${text}”. Type it like this: 1200.50.`,
            ),
          );
          // The typed text stays, under the field's own reason.
          expect(field).toHaveValue(text);
          expect(field).toHaveAccessibleDescription(
            "Write the number like 1200.5, without a thousands separator.",
          );
        }
        expect(sent).toEqual([]);
        expect(toast.success).not.toHaveBeenCalled();
      },
    );

    it("keeps an unreadable price to be corrected, and sends the corrected one", async () => {
      const sent: unknown[] = [];
      server.use(
        http.put("/api/v1/sales/prices/base/:id", async ({ request }) => {
          sent.push(await request.json());
          return HttpResponse.json({});
        }),
      );
      const user = renderPage(<PricesPage />, "/sales/prices");
      await retypePrice(user, "1,250");
      const field = screen.getByLabelText("Price of Raspberry syrup");

      await user.click(field);
      expect(field).toHaveValue("1,250");
      await user.type(field, "{Backspace>4}250{Enter}");

      await waitFor(() =>
        expect(sent).toEqual([{ price: "1250", version: 1 }]),
      );
      expect(field).not.toHaveAccessibleDescription();
    });

    it("leaves an unreadable price behind when other prices are shown", async () => {
      server.use(
        http.get("/api/v1/partners", () =>
          HttpResponse.json(onePage([CUSTOMER])),
        ),
        http.get("/api/v1/partners/:id", () => HttpResponse.json(CUSTOMER)),
      );
      const user = renderPage(<PricesPage />, "/sales/prices", undefined, {
        keepCache: true,
      });
      const price = () => screen.getByLabelText("Price of Raspberry syrup");
      // Both sets of prices are loaded once, so neither table waits again.
      await screen.findByLabelText("Price of Raspberry syrup");
      await pickCustomer(user);
      await screen.findByLabelText("Price of Raspberry syrup");
      await user.selectOptions(screen.getByLabelText("Show"), "base");
      await retypePrice(user, "1,250");

      await user.selectOptions(screen.getByLabelText("Show"), "customer");

      expect(price()).toHaveValue("PLN\u00a011.50");
      expect(price()).not.toHaveAccessibleDescription();
    });

    it("shows how to type a price in the reader's own decimal mark", async () => {
      await withLanguage("pl", async () => {
        const user = renderPage(<PricesPage />, "/sales/prices");
        const field = await screen.findByLabelText("Cena: Raspberry syrup");
        await user.clear(field);
        await user.type(field, "1 25");
        await user.tab();
        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(
            "Nie zapisano ceny: Raspberry syrup. Nie udało się odczytać „1 25”. Wpisz ją tak: 1200,50.",
          ),
        );
      });
    });

    it("sends and says nothing when a price is left as it was", async () => {
      const sent: unknown[] = [];
      server.use(
        http.put("/api/v1/sales/prices/base/:id", async ({ request }) => {
          sent.push(await request.json());
          return HttpResponse.json({});
        }),
      );
      const user = renderPage(<PricesPage />, "/sales/prices");
      await retypePrice(user, "11.5");
      expect(toast.error).not.toHaveBeenCalled();
      // A save that follows is the only one sent, and the only one confirmed.
      await retypePrice(user, "12.50");
      await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
      expect(sent).toEqual([{ price: "12.50", version: 1 }]);
    });

    it("still says a price was saved after the screen is left", async () => {
      let answer: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        answer = resolve;
      });
      let asked = false;
      server.use(
        http.put("/api/v1/sales/prices/base/:id", async () => {
          asked = true;
          await held;
          return HttpResponse.json({});
        }),
      );
      const user = renderPage(<PricesPage />, "/sales/prices");
      await retypePrice(user, "12.50");
      await waitFor(() => expect(asked).toBe(true));
      cleanup();
      answer();
      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith(
          expect.stringContaining("Price of Raspberry syrup saved"),
          withUndo,
        ),
      );
    });

    async function chooseDispatchPlace(user: ReturnType<typeof renderPage>) {
      const picker = await screen.findByRole("combobox", {
        name: "Goods ship from",
      });
      await waitFor(() => expect(picker).toBeEnabled());
      await user.click(picker);
      await user.click(
        await screen.findByRole("option", { name: /Main Warehouse/ }),
      );
      return picker;
    }

    it("saves the dispatch location as it is chosen, with no Save button", async () => {
      serveLocations([{ id: "loc-main", name: "Main Warehouse" }]);
      let stored: string | null = null;
      server.use(
        http.get("/api/v1/sales/settings", () =>
          HttpResponse.json({
            dispatch_location_id: stored,
            default_dispatch_location_id: null,
          }),
        ),
        http.put("/api/v1/sales/settings", async ({ request }) => {
          const body = (await request.json()) as {
            dispatch_location_id: string;
          };
          stored = body.dispatch_location_id;
          return HttpResponse.json({});
        }),
      );
      const user = renderPage(<PricesPage />, "/sales/prices");
      expect(
        screen.queryByRole("button", { name: "Save" }),
      ).not.toBeInTheDocument();
      const picker = await chooseDispatchPlace(user);

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith(
          "Saved where goods ship from",
        ),
      );
      expect(stored).toBe("loc-main");
      expect(picker).toHaveTextContent("Main Warehouse");
    });

    it("goes back to the stored dispatch location when the choice is refused", async () => {
      serveLocations([{ id: "loc-main", name: "Main Warehouse" }]);
      server.use(
        http.get("/api/v1/sales/settings", () =>
          HttpResponse.json({
            dispatch_location_id: null,
            default_dispatch_location_id: null,
          }),
        ),
        http.put("/api/v1/sales/settings", () =>
          HttpResponse.json({ detail: "Not a place" }, { status: 422 }),
        ),
      );
      const user = renderPage(<PricesPage />, "/sales/prices");
      const picker = await chooseDispatchPlace(user);

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith("Not a place"),
      );
      expect(picker).not.toHaveTextContent("Main Warehouse");
      expect(toast.success).not.toHaveBeenCalled();
    });

    function serveDispatchPlace(
      stored: string | null,
      byDefault: string | null,
    ) {
      server.use(
        http.get("/api/v1/sales/settings", () =>
          HttpResponse.json({
            dispatch_location_id: stored,
            default_dispatch_location_id: byDefault,
          }),
        ),
      );
    }

    it("names the default location when none is chosen", async () => {
      serveLocations([{ id: "loc-main", name: "Main Warehouse" }]);
      serveDispatchPlace(null, "loc-main");
      renderPage(<PricesPage />, "/sales/prices");
      const picker = await screen.findByRole("combobox", {
        name: "Goods ship from",
      });
      await waitFor(() =>
        expect(picker).toHaveTextContent("Default: Main Warehouse"),
      );
    });

    it("names the default location as the way back from a chosen one", async () => {
      serveLocations([
        { id: "loc-main", name: "Main Warehouse" },
        { id: "loc-shop", name: "Shop" },
      ]);
      serveDispatchPlace("loc-shop", "loc-main");
      const user = renderPage(<PricesPage />, "/sales/prices");
      const picker = await screen.findByRole("combobox", {
        name: "Goods ship from",
      });
      await waitFor(() => expect(picker).toHaveTextContent("Shop"));
      await user.click(picker);
      expect(
        await screen.findByText("Default: Main Warehouse"),
      ).toBeInTheDocument();
    });

    it("asks for a location when the warehouse has no default", async () => {
      serveLocations([{ id: "loc-main", name: "Main Warehouse" }]);
      serveDispatchPlace(null, null);
      renderPage(<PricesPage />, "/sales/prices");
      const picker = await screen.findByRole("combobox", {
        name: "Goods ship from",
      });
      await waitFor(() =>
        expect(picker).toHaveTextContent("Choose a location"),
      );
    });

    it("leaves out quarantine locations only", async () => {
      const requests = serveLocations([
        { id: "loc-main", name: "Main Warehouse" },
      ]);
      serveDispatchPlace(null, null);
      const user = renderPage(<PricesPage />, "/sales/prices");
      const picker = await screen.findByRole("combobox", {
        name: "Goods ship from",
      });
      await waitFor(() => expect(picker).toBeEnabled());
      await user.click(picker);
      await screen.findByRole("option", { name: /Main Warehouse/ });
      const offers = requests.filter((params) => !params.has("ids"));
      expect(offers.length).toBeGreaterThan(0);
      for (const params of offers) {
        expect(params.get("exclude_quarantine")).toBe("true");
        expect(params.has("exclude_held_back")).toBe(false);
      }
    });
  });

  it("shows no cost or margin column without the margin permission", async () => {
    server.use(
      http.get("/api/v1/sales/prices", () => HttpResponse.json(prices)),
    );
    renderPage(<PricesPage />, "/sales/prices");
    expect(await screen.findByText("Raspberry syrup")).toBeInTheDocument();
    expect(screen.queryByText("Profit (% of price)")).not.toBeInTheDocument();
  });

  it("prints the product unit in the reader's language", async () => {
    server.use(
      http.get("/api/v1/sales/prices", () => HttpResponse.json(prices)),
    );
    await withLanguage("pl", async () => {
      renderPage(<PricesPage />, "/sales/prices");
      const row = (await screen.findByText("Raspberry syrup")).closest("tr");
      expect(row).not.toBeNull();
      expect(row).toHaveTextContent("/ szt.");
      expect(row).not.toHaveTextContent("/ pcs");
    });
  });

  it("names the price list a price comes from in the source column", async () => {
    server.use(
      http.get("/api/v1/sales/prices", () =>
        HttpResponse.json({
          ...prices,
          items: [
            {
              ...prices.items[0],
              source: "list_row",
              source_name: "Kawiarnie",
              price: "9.000000",
            },
            {
              ...prices.items[0],
              product_template_id: "22222222-2222-4222-8222-222222222222",
              name: "Green tea",
              source: "list_rule",
              source_name: "Kawiarnie",
              price: "10.350000",
            },
          ],
        }),
      ),
    );
    await withLanguage("pl", async () => {
      renderPage(<PricesPage />, "/sales/prices");
      const syrup = (await screen.findByText("Raspberry syrup")).closest("tr");
      const tea = (await screen.findByText("Green tea")).closest("tr");
      expect(syrup).not.toBeNull();
      expect(tea).not.toBeNull();
      expect(syrup).toHaveTextContent("cennik: Kawiarnie");
      expect(tea).toHaveTextContent("cennik: Kawiarnie");
    });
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
    expect(
      within(row as HTMLElement).getByText("not known"),
    ).toBeInTheDocument();
    expect(screen.getByText("Profit (% of price)")).toBeInTheDocument();
  });

  it("removes a base price when its field is cleared", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage"]);
    let removed = false;
    const deleted: Array<string | undefined> = [];
    server.use(
      http.get("/api/v1/sales/prices", () =>
        HttpResponse.json({
          ...prices,
          items: [
            {
              ...prices.items[0],
              base_price: removed ? null : "11.500000",
              price: removed ? null : "11.500000",
              source: removed ? null : "base",
              version: removed ? null : 1,
            },
          ],
        }),
      ),
      http.delete("/api/v1/sales/prices/base/:productId", ({ params }) => {
        deleted.push(params.productId as string | undefined);
        removed = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.get("/api/v1/sales/settings", () =>
        HttpResponse.json({
          dispatch_location_id: null,
          default_dispatch_location_id: null,
        }),
      ),
    );
    const user = renderPage(<PricesPage />, "/sales/prices");
    const price = await screen.findByLabelText("Price of Raspberry syrup");
    await waitFor(() => expect(price).toHaveValue("PLN\u00a011.50"));
    expect(price.closest(".w-28")).toHaveClass("md:ml-auto");

    await user.clear(price);
    await user.tab();

    await waitFor(() => expect(deleted).toEqual([PRODUCT_ID]));
    await waitFor(() => expect(price).toHaveValue(""));
  });

  it("removes a customer's own price when its field is cleared and shows the fallback", async () => {
    let removed = false;
    const deleted: Array<[string | undefined, string | undefined]> = [];
    server.use(
      http.get("/api/v1/partners", () =>
        HttpResponse.json(onePage([CUSTOMER])),
      ),
      http.get("/api/v1/partners/:id", () => HttpResponse.json(CUSTOMER)),
      http.get("/api/v1/sales/prices", () =>
        HttpResponse.json({
          ...prices,
          items: [
            {
              ...prices.items[0],
              price: removed ? "10.350000" : "8.500000",
              source: removed ? "list_rule" : "customer",
              version: removed ? null : 1,
            },
          ],
        }),
      ),
      http.delete(
        "/api/v1/sales/prices/customers/:partnerId/:productId",
        ({ params }) => {
          deleted.push([
            params.partnerId as string | undefined,
            params.productId as string | undefined,
          ]);
          removed = true;
          return new HttpResponse(null, { status: 204 });
        },
      ),
    );
    const user = renderPage(<PricesPage />, "/sales/prices");
    await pickCustomer(user);
    const price = await screen.findByLabelText("Price of Raspberry syrup");
    await waitFor(() => expect(price).toHaveValue("PLN\u00a08.50"));

    await user.clear(price);
    await user.tab();

    await waitFor(() => expect(deleted).toEqual([[PARTNER_ID, PRODUCT_ID]]));
    await waitFor(() => expect(price).toHaveValue("PLN\u00a010.35"));
  });

  it("restores a customer's list price when cleared and sends no delete", async () => {
    let deletes = 0;
    server.use(
      http.get("/api/v1/partners", () =>
        HttpResponse.json(onePage([CUSTOMER])),
      ),
      http.get("/api/v1/partners/:id", () => HttpResponse.json(CUSTOMER)),
      http.get("/api/v1/sales/prices", () =>
        HttpResponse.json({
          ...prices,
          items: [
            {
              ...prices.items[0],
              price: "10.350000",
              source: "list_rule",
              version: null,
            },
          ],
        }),
      ),
      http.delete(
        "/api/v1/sales/prices/customers/:partnerId/:productId",
        () => {
          deletes += 1;
          return new HttpResponse(null, { status: 204 });
        },
      ),
    );
    const user = renderPage(<PricesPage />, "/sales/prices");
    await pickCustomer(user);
    const price = await screen.findByLabelText("Price of Raspberry syrup");
    await waitFor(() => expect(price).toHaveValue("PLN\u00a010.35"));

    await user.clear(price);
    await user.tab();

    expect(price).toHaveValue("PLN\u00a010.35");
    expect(deletes).toBe(0);
  });

  it("shows a price in the reader's money format after saving it", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage"]);
    let saved = "11.500000";
    const sent: Array<{ price?: string }> = [];
    server.use(
      http.get("/api/v1/organizations/my", () =>
        HttpResponse.json({
          id: "1",
          name: "Test Organization",
          currency: "USD",
        }),
      ),
      http.get("/api/v1/sales/prices", () =>
        HttpResponse.json({
          ...prices,
          items: [{ ...prices.items[0], price: saved }],
        }),
      ),
      http.put("/api/v1/sales/prices/base/:productId", async ({ request }) => {
        const body = (await request.json()) as { price?: string };
        sent.push(body);
        saved = body.price ?? saved;
        return new HttpResponse(null, { status: 204 });
      }),
      http.get("/api/v1/sales/settings", () =>
        HttpResponse.json({
          dispatch_location_id: null,
          default_dispatch_location_id: null,
        }),
      ),
    );
    await withLanguage("pl", async () => {
      const user = renderPage(<PricesPage />, "/sales/prices");
      const price = await screen.findByLabelText("Cena: Raspberry syrup");
      await waitFor(() => expect(price).toHaveValue("11,50\u00a0USD"));

      await user.clear(price);
      await user.type(price, "12,50");
      await user.tab();

      await waitFor(() =>
        expect(sent).toEqual([{ price: "12.50", version: 1 }]),
      );
      await waitFor(() => expect(price).toHaveValue("12,50\u00a0USD"));
    });
  });

  it("names the currency in the price table heading before one is entered", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage"]);
    server.use(
      http.get("/api/v1/organizations/my", () =>
        HttpResponse.json({
          id: "1",
          name: "Test Organization",
          currency: "PLN",
        }),
      ),
      http.get("/api/v1/sales/prices", () =>
        HttpResponse.json({
          ...prices,
          items: [
            {
              ...prices.items[0],
              price: null,
              base_price: null,
              source: null,
            },
          ],
        }),
      ),
      http.get("/api/v1/sales/settings", () =>
        HttpResponse.json({
          dispatch_location_id: null,
          default_dispatch_location_id: null,
        }),
      ),
    );
    renderPage(<PricesPage />, "/sales/prices");
    const header = await screen.findByRole("columnheader", {
      name: /Price before tax/,
    });
    expect(header).toHaveTextContent("PLN");
  });

  it("names the currency beside the net price before one is entered", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage"]);
    server.use(
      http.get("/api/v1/organizations/my", () =>
        HttpResponse.json({
          id: "1",
          name: "Test Organization",
          currency: "PLN",
        }),
      ),
      http.get("/api/v1/sales/prices", () =>
        HttpResponse.json({
          ...prices,
          items: [
            {
              ...prices.items[0],
              price: null,
              base_price: null,
              source: null,
            },
          ],
        }),
      ),
      http.get("/api/v1/sales/settings", () =>
        HttpResponse.json({
          dispatch_location_id: null,
          default_dispatch_location_id: null,
        }),
      ),
    );
    const realMatchMedia = vi.mocked(window.matchMedia).getMockImplementation();
    mockPhoneViewport();
    try {
      renderPage(<PricesPage />, "/sales/prices");
      const card = await screen.findByTestId("price-card");
      const price = within(card).getByLabelText("Price of Raspberry syrup");
      expect(price).toHaveValue("");
      expect(price).toHaveAttribute("placeholder", "no price");
      // One line names the prices shown and their currency for every row.
      expect(
        screen.getByTestId("prices-shown").parentElement,
      ).toHaveTextContent("Base pricesPrice before tax (PLN)");
    } finally {
      vi.mocked(window.matchMedia).mockImplementation(realMatchMedia!);
    }
  });

  it("shows half a unit with two decimals in the reader's money format", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage"]);
    server.use(
      http.get("/api/v1/organizations/my", () =>
        HttpResponse.json({
          id: "1",
          name: "Test Organization",
          currency: "USD",
        }),
      ),
      http.get("/api/v1/sales/prices", () =>
        HttpResponse.json({
          ...prices,
          items: [{ ...prices.items[0], price: "0.500000" }],
        }),
      ),
      http.get("/api/v1/sales/settings", () =>
        HttpResponse.json({
          dispatch_location_id: null,
          default_dispatch_location_id: null,
        }),
      ),
    );
    await withLanguage("pl", async () => {
      renderPage(<PricesPage />, "/sales/prices");
      const price = await screen.findByLabelText("Cena: Raspberry syrup");
      await waitFor(() => expect(price).toHaveValue("0,50\u00a0USD"));
    });
  });

  it("shows each price as a row on a phone, with tax and source behind its name", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage", "sales:margin"]);
    server.use(
      http.get("/api/v1/sales/prices", () =>
        HttpResponse.json({
          ...prices,
          items: [
            {
              ...prices.items[0],
              cost: "5.000000",
              margin_percent: "56.5",
              no_cost: false,
            },
          ],
        }),
      ),
      http.get("/api/v1/sales/settings", () =>
        HttpResponse.json({
          dispatch_location_id: null,
          default_dispatch_location_id: null,
        }),
      ),
    );
    const realMatchMedia = vi.mocked(window.matchMedia).getMockImplementation();
    mockPhoneViewport();
    try {
      const user = renderPage(<PricesPage />, "/sales/prices");
      const name = await screen.findByRole("button", {
        name: "Raspberry syrup",
      });

      expect(screen.queryByRole("table")).not.toBeInTheDocument();
      const card = screen.getByTestId("price-card");
      expect(card).toHaveTextContent(/cost PLN\s5\.00 · profit 56\.5%/);
      expect(within(card).queryByText("Tax")).not.toBeInTheDocument();
      await user.click(name);
      expect(within(card).getByText("Tax")).toBeInTheDocument();
      expect(within(card).getByText("23%")).toBeInTheDocument();
      expect(within(card).getByText("base price")).toBeInTheDocument();
      expect(
        within(card).getByLabelText("Price of Raspberry syrup"),
      ).toBeInTheDocument();
    } finally {
      vi.mocked(window.matchMedia).mockImplementation(realMatchMedia!);
    }
  });

  it("names the price list a card's price comes from on a phone", async () => {
    signInWith(["sales:read"]);
    server.use(
      http.get("/api/v1/sales/prices", () =>
        HttpResponse.json({
          ...prices,
          items: [
            {
              ...prices.items[0],
              source: "list_row",
              source_name: "Kawiarnie",
              price: "9.000000",
            },
          ],
        }),
      ),
    );
    const realMatchMedia = vi.mocked(window.matchMedia).getMockImplementation();
    mockPhoneViewport();
    try {
      await withLanguage("pl", async () => {
        const user = renderPage(<PricesPage />, "/sales/prices");
        const card = await screen.findByTestId("price-card");
        await user.click(
          within(card).getByRole("button", { name: "Raspberry syrup" }),
        );
        expect(within(card).getByText("cennik: Kawiarnie")).toBeInTheDocument();
      });
    } finally {
      vi.mocked(window.matchMedia).mockImplementation(realMatchMedia!);
    }
  });

  it("says at the row why a phone's price was refused, until it is typed again", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage"]);
    server.use(
      http.get("/api/v1/sales/prices", () => HttpResponse.json(prices)),
      http.put("/api/v1/sales/prices/base/:productId", () =>
        HttpResponse.json(
          { detail: "Someone else changed this price." },
          { status: 409 },
        ),
      ),
    );
    mockPhoneViewport();
    const user = renderPage(<PricesPage />, "/sales/prices");
    const price = await screen.findByLabelText("Price of Raspberry syrup");

    await user.clear(price);
    await user.type(price, "9{Enter}");

    await waitFor(() =>
      expect(price).toHaveAccessibleDescription(
        "Someone else changed this price.",
      ),
    );
    expect(screen.getByTestId("price-card")).toHaveTextContent(
      "Someone else changed this price.",
    );
    // The stored price stands again, as it does on a wide screen.
    expect(price).toHaveValue("11.50");
    await user.click(price);
    expect(price).not.toHaveAccessibleDescription();
  });

  it("keeps a phone's unreadable price in its box and says why once, at the row", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage"]);
    server.use(
      http.get("/api/v1/sales/prices", () => HttpResponse.json(prices)),
    );
    mockPhoneViewport();
    const user = renderPage(<PricesPage />, "/sales/prices");
    const price = await screen.findByLabelText("Price of Raspberry syrup");
    const said =
      "Price of Raspberry syrup not saved: could not read “1,250”. Type it like this: 1200.50.";

    await user.clear(price);
    await user.type(price, "1,250{Enter}");

    expect(price).toHaveValue("1,250");
    expect(price).toHaveAccessibleDescription(said);
    expect(
      within(screen.getByTestId("price-card")).queryByRole("alert"),
    ).not.toBeInTheDocument();
  });

  it("offers the customer on a phone's page when the filter sheet closed without one", async () => {
    signInWith(["sales:read"]);
    server.use(
      http.get("/api/v1/partners", () =>
        HttpResponse.json(onePage([CUSTOMER])),
      ),
      http.get("/api/v1/partners/:id", () => HttpResponse.json(CUSTOMER)),
      http.get("/api/v1/sales/prices", () => HttpResponse.json(prices)),
    );
    mockPhoneViewport();
    const user = renderPage(<PricesPage />, "/sales/prices");
    await screen.findByTestId("price-card");

    await user.click(screen.getByTestId("list-filters"));
    await user.selectOptions(screen.getByLabelText("Show"), "customer");
    await user.click(screen.getByRole("button", { name: "Show" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.queryByTestId("price-card")).not.toBeInTheDocument();

    await user.click(screen.getByRole("combobox", { name: "Customer" }));
    await user.click(
      await screen.findByRole("option", { name: /Delikatesy Pod Zegarem/ }),
    );

    expect(await screen.findByTestId("price-card")).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Customer" }),
    ).not.toBeInTheDocument();
  });

  it("chooses a price list in a phone's filter sheet and names it over the rows", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage"]);
    const asked: string[] = [];
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json({
          items: [
            {
              id: "list-1",
              name: "Cafés",
              rule_percent: null,
              version: 1,
              rows: [],
              customer_ids: [],
              customer_names: [],
            },
          ],
        }),
      ),
      http.get("/api/v1/sales/prices", ({ request }) => {
        asked.push(new URL(request.url).searchParams.get("scope_id") ?? "");
        return HttpResponse.json(prices);
      }),
    );
    mockPhoneViewport();
    const user = renderPage(<PricesPage />, "/sales/prices");
    await screen.findByTestId("price-card");

    await user.click(screen.getByTestId("list-filters"));
    const sheet = within(await screen.findByRole("dialog"));
    await user.selectOptions(sheet.getByLabelText("Show"), "list");
    await user.selectOptions(
      await sheet.findByLabelText("Price list"),
      await sheet.findByRole("option", { name: "Cafés" }),
    );
    await user.click(screen.getByRole("button", { name: "Show" }));

    expect(screen.getByTestId("prices-shown")).toHaveTextContent("Cafés");
    expect(screen.getByTestId("list-filters")).toHaveTextContent("1");
    await waitFor(() => expect(asked).toContain("list-1"));
  });

  it("prints the whole table from a phone too", async () => {
    signInWith(["sales:read", "sales:margin"]);
    let printed = "";
    const print = vi.spyOn(window, "print").mockImplementation(() => {
      printed =
        document.querySelector('[data-testid="prices-print"] table')
          ?.textContent ?? "";
    });
    server.use(
      http.get("/api/v1/sales/prices", () => HttpResponse.json(prices)),
    );
    mockPhoneViewport();
    const user = renderPage(<PricesPage />, "/sales/prices");
    await screen.findByTestId("price-card");

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("button", { name: "Print" }));

    await waitFor(() => expect(printed).toContain("23%"));
    print.mockRestore();
  });

  it("opens where orders ship from in the phone's menu", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage"]);
    server.use(
      http.get("/api/v1/sales/prices", () => HttpResponse.json(prices)),
      http.get("/api/v1/sales/settings", () =>
        HttpResponse.json({
          dispatch_location_id: null,
          default_dispatch_location_id: null,
        }),
      ),
    );
    mockPhoneViewport();
    const user = renderPage(<PricesPage />, "/sales/prices");
    await screen.findByTestId("price-card");
    expect(screen.queryByText("Goods ship from")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(
      await screen.findByRole("button", { name: "Where orders ship from" }),
    );

    expect(await screen.findByText("Goods ship from")).toBeInTheDocument();
  });

  it("keeps the price lists in a fold above the product table", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage"]);
    server.use(
      http.get("/api/v1/sales/prices", () => HttpResponse.json(prices)),
      http.get("/api/v1/sales/settings", () =>
        HttpResponse.json({
          dispatch_location_id: null,
          default_dispatch_location_id: null,
        }),
      ),
    );
    renderPage(<PricesPage />, "/sales/prices");

    const toggle = await screen.findByTestId("price-lists-toggle");
    const table = await screen.findByRole("table", { name: "Prices" });
    expect(toggle.closest("details")).not.toHaveAttribute("open");
    expect(
      toggle.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("Price lists")).toBeInTheDocument();
  });
});

describe("the phone's sales navigation and tools", () => {
  it("shows three views in a phone's bottom bar and the rest under More", () => {
    const items = moduleRegistry.getModuleNav("sales")?.items ?? [];
    expect(items.every((item) => item.showOnMobile !== false)).toBe(true);
    expect(items.filter((i) => i.mobileBar).map((i) => i.path)).toEqual([
      "/sales",
      "/sales/orders",
      "/sales/prices",
    ]);
  });

  it("says what an order sheet must carry, and where that is explained", () => {
    renderPage(<ImportPage />, "/sales/import");

    expect(screen.getByText(/SKU or barcode/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "How to prepare the sheet" }),
    ).toHaveAttribute("href", "/sales/guide");
  });

  it("offers a translated button for the sheet file, not the browser's own", async () => {
    const user = userEvent.setup();
    renderPage(<ImportPage />, "/sales/import");
    const input = document.querySelector('input[type="file"]');
    expect(input).not.toBeNull();
    expect(input).toHaveClass("hidden");
    const choose = screen.getByRole("button", { name: "Choose a sheet…" });
    const click = vi.spyOn(input as HTMLInputElement, "click");
    await user.click(choose);
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });

  it("shows the promised day and the lines on an order list row", async () => {
    const promisedDate = format(addDays(new Date(), 5), "yyyy-MM-dd");
    const row = {
      id: ORDER_ID,
      number: "ZK/2026/0001",
      status: "CONFIRMED",
      urgent: false,
      shipping_state: "ready",
      payment_state: "unpaid",
      origin: "typed",
      partner_id: PARTNER_ID,
      partner_name: "Cafe Rose",
      promised_date: promisedDate,
      fulfillment: "pickup",
      customer_reference: null,
      currency: "PLN",
      total_gross: "123.00",
      owed_now: "0.00",
      late: false,
      created_at: "2026-12-01T10:00:00Z",
      lines: [{ name: "Raspberry syrup", quantity: "2.000", unit: "pcs" }],
    };
    server.use(
      http.get("/api/v1/sales/orders", () =>
        HttpResponse.json({
          items: [row],
          total: 1,
          limit: 25,
          offset: 0,
          has_more: false,
          total_capped: false,
          next_cursor: null,
        }),
      ),
    );
    renderPage(<OrdersPage />, "/sales/orders");
    expect(await screen.findByText("Cafe Rose")).toBeInTheDocument();
    expect(
      screen.getByText(`Due: ${formatDate(promisedDate)}`),
    ).toBeInTheDocument();
    expect(screen.getByText(/Raspberry syrup × 2/)).toBeInTheDocument();
  });

  it("gives a phone each order as a row, its status filter in the sheet", async () => {
    mockPhoneViewport();
    const row = {
      id: ORDER_ID,
      number: "ZK/2026/0001",
      status: "CONFIRMED",
      urgent: true,
      shipping_state: "ready",
      payment_state: "unpaid",
      origin: "typed",
      partner_id: PARTNER_ID,
      partner_name: "Cafe Rose",
      promised_date: "2026-12-24",
      customer_reference: "PO-77",
      currency: "PLN",
      total_gross: "123.00",
      owed_now: "0.00",
      late: false,
      created_at: "2026-12-01T10:00:00Z",
      lines: [{ name: "Raspberry syrup", quantity: "2", unit: "pcs" }],
    };
    let askedStatus: string | null = null;
    server.use(
      http.get("/api/v1/sales/orders", ({ request }) => {
        askedStatus = new URL(request.url).searchParams.get("status");
        return HttpResponse.json({
          items: [row],
          total: 1,
          limit: 25,
          offset: 0,
          has_more: false,
          total_capped: false,
          next_cursor: null,
        });
      }),
    );
    const user = renderPage(<OrdersPage />, "/sales/orders");

    const link = await screen.findByRole("link", { name: "Cafe Rose" });
    expect(link).toHaveAttribute("href", `/sales/orders/${ORDER_ID}`);
    const listed = link.closest("li")!;
    for (const said of [
      /ZK\/2026\/0001 · PO-77/,
      /Due: /,
      /Raspberry syrup × 2/,
      /123[.,]00/,
      /Unpaid/,
      /Urgent/,
    ]) {
      expect(within(listed).getByText(said)).toBeInTheDocument();
    }
    expect(screen.getByText("1 order")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();

    await user.click(screen.getByTestId("list-filters"));
    const sheet = within(await screen.findByRole("dialog"));
    await user.selectOptions(sheet.getByLabelText("Status"), "AWAITING");
    await waitFor(() => expect(askedStatus).toBe("AWAITING"));
    expect(screen.getByTestId("list-filters")).toHaveTextContent("1");
  });

  it("puts the order amount after the badges, on the row's right edge", async () => {
    const row = {
      id: ORDER_ID,
      number: "ZK/2026/0001",
      status: "CONFIRMED",
      urgent: false,
      shipping_state: "ready",
      payment_state: "unpaid",
      origin: "typed",
      partner_id: PARTNER_ID,
      partner_name: "Cafe Rose",
      promised_date: null,
      customer_reference: null,
      currency: "PLN",
      total_gross: "123.00",
      owed_now: "0.00",
      late: false,
      created_at: "2026-12-01T10:00:00Z",
    };
    server.use(
      http.get("/api/v1/sales/orders", () =>
        HttpResponse.json({
          items: [row],
          total: 1,
          limit: 25,
          offset: 0,
          has_more: false,
          total_capped: false,
          next_cursor: null,
        }),
      ),
    );
    renderPage(<OrdersPage />, "/sales/orders");
    const link = (await screen.findByText("Cafe Rose")).closest("a");
    const amount = link?.querySelector(".ml-auto");
    expect(amount).not.toBeNull();
    expect(amount).toHaveTextContent(/123[.,]00/);
    expect(link?.lastElementChild).toBe(amount);
  });
});

describe("the list searches", () => {
  it.each([
    ["price list", <PricesPage />, "Search products"],
    ["order list", <OrdersPage />, /Number, customer/],
  ])(
    "holds the %s search to the length the server accepts",
    async (_name, page, label) => {
      renderPage(page);
      expect(await screen.findByLabelText(label)).toHaveAttribute(
        "maxlength",
        "100",
      );
    },
  );
});

describe("the order list and import", () => {
  it("draws the search and the status in the bar every list has", async () => {
    renderPage(<OrdersPage />, "/sales/orders");

    expect(await screen.findByPlaceholderText(/Number, customer/)).toBe(
      screen.getByTestId("list-search-input"),
    );
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveValue("");
  });

  it("opens the order list on the status named in the address", async () => {
    let askedStatus: string | null = "not asked";
    server.use(
      http.get("/api/v1/sales/orders", ({ request }) => {
        askedStatus = new URL(request.url).searchParams.get("status");
        return HttpResponse.json({
          items: [],
          total: 0,
          limit: 25,
          offset: 0,
          has_more: false,
          total_capped: false,
          next_cursor: null,
        });
      }),
    );
    const user = renderPage(<OrdersPage />, "/sales/orders?status=AWAITING");

    expect(screen.getByLabelText("Status")).toHaveValue("AWAITING");
    await waitFor(() => expect(askedStatus).toBe("AWAITING"));

    await user.selectOptions(screen.getByLabelText("Status"), "");
    await waitFor(() => expect(askedStatus).toBeNull());
  });

  it("offers no import of a sheet that has column names and no rows", async () => {
    server.use(
      http.post("/api/v1/sales/orders/import/analyze", () =>
        HttpResponse.json({
          headers: ["Customer", "SKU", "Quantity"],
          total_rows: 0,
        }),
      ),
    );
    const user = userEvent.setup();
    renderPage(<ImportPage />, "/sales/import");

    await user.upload(
      document.querySelector('input[type="file"]') as HTMLInputElement,
      new File(["Customer,SKU,Quantity"], "orders.csv", { type: "text/csv" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The file has column names but no rows to import.",
    );
    expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
  });

  it("keeps a damaged sheet's refusal on the card and clears the chosen file", async () => {
    const message =
      "This file could not be read as a spreadsheet. Check that it is a valid .xlsx or .csv file and try again.";
    server.use(
      http.post("/api/v1/sales/orders/import/analyze", () =>
        HttpResponse.json(
          { detail: { code: "SHEET_UNREADABLE", message } },
          { status: 400 },
        ),
      ),
    );
    vi.mocked(toast.error).mockClear();
    const user = userEvent.setup();
    renderPage(<ImportPage />, "/sales/import");
    const input = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    const file = new File(["not a zip"], "zly-plik.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    await user.upload(input, file);

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByText("zly-plik.xlsx")).not.toBeInTheDocument();
    expect(input.value).toBe("");
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe("a sales screen whose read failed", () => {
  const down = () => new HttpResponse(null, { status: 500 });

  it("does not tell a seller there is no such customer", async () => {
    server.use(http.get("/api/v1/partners", down));
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new",
      "/sales/orders/new",
    );

    await user.click(await screen.findByRole("combobox", { name: "Customer" }));

    expect(
      await screen.findByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("No such customer")).toBeNull();
  });

  it("offers no choice over a dispatch location it could not read", async () => {
    signInWith(["sales:read", "sales:write", "sales:manage"]);
    let failing = true;
    server.use(
      http.get("/api/v1/sales/prices", () =>
        HttpResponse.json({ items: [], total: 0, offset: 0, limit: 50 }),
      ),
      http.get("/api/v1/sales/settings", () =>
        failing ? down() : HttpResponse.json({ dispatch_location_id: null }),
      ),
    );
    const user = renderPage(<PricesPage />, "/sales/prices");

    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByText("Dispatch from")).toBeNull();
    expect(
      screen.queryByRole("combobox", { name: "Goods ship from" }),
    ).toBeNull();

    failing = false;
    await user.click(retry);

    const picker = await screen.findByRole("combobox", {
      name: "Goods ship from",
    });
    await waitFor(() => expect(picker).toBeEnabled());
  });

  it("names the order it could not load and keeps a way back to the list", async () => {
    server.use(http.get("/api/v1/sales/orders/:id", down));
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );

    expect(
      await screen.findByRole("heading", { name: "Could not load the order" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("The server did not answer the request for this order."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to orders" }),
    ).toHaveAttribute("href", "/sales/orders");
  });
});

describe("sales screens for an account that cannot write", () => {
  beforeEach(() => signInWith(["sales:read"]));

  it("gives no order form, only a way to the orders", () => {
    renderPage(<NewOrderPage />, "/sales/orders/new?from_message=1");

    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("Your account cannot do this");
    expect(within(note).getByRole("link", { name: "Orders" })).toHaveAttribute(
      "href",
      "/sales/orders",
    );
    expect(
      screen.queryByRole("combobox", { name: "Customer" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save and confirm" }),
    ).not.toBeInTheDocument();
  });

  it("does not ask a reader to check and confirm an incoming order", async () => {
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          status: "AWAITING",
          // No lines, so nothing asks what could be supplied.
          lines: [],
          asked: {
            wanted_date: null,
            customer_reference: null,
            note: null,
            lines: [],
          },
        }),
      ),
    );
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${order.id}`,
      "/sales/orders/:id",
    );

    expect(
      await screen.findByText(
        "The customer is waiting for a confirmation and nothing is reserved yet.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/check the quantities/i)).not.toBeInTheDocument();
  });

  it("wraps the guide's code at spaces, inside a word only when it must", () => {
    renderPage(<GuidePage />);
    for (const block of document.querySelectorAll("pre")) {
      expect(block).toHaveClass("[overflow-wrap:anywhere]");
      expect(block).not.toHaveClass("break-all");
    }
    expect(document.querySelectorAll("pre").length).toBeGreaterThan(0);
  });

  it("says the guide is view only", () => {
    renderPage(<GuidePage />);

    expect(screen.getByRole("note")).toHaveTextContent(
      "You can view this, not change it",
    );
  });
});

describe("an order on a phone", () => {
  const renderOrder = () =>
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );

  it("draws the order as rows, a line's edit and remove behind a press", async () => {
    mockPhoneViewport();
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          lines: [
            line,
            {
              ...line,
              id: "line-2",
              line_number: 2,
              name: "Cherry syrup",
              quantity_shipped: "0",
              quantity_returned: "0",
              quantity_reserved: "10.000",
            },
          ],
          payments: [
            {
              id: "payment-1",
              paid_on: "2026-12-02",
              amount: "20.00",
              method: "cash",
              note: "advance",
            },
          ],
        }),
      ),
    );
    const user = renderOrder();

    const lines = within(await screen.findByTestId("order-lines"));
    const [shipped, untouched] = lines.getAllByTestId("order-line");
    expect(shipped).toHaveTextContent("Raspberry syrup");
    expect(shipped).toHaveTextContent("€123.00");
    // What went out stays in sight; the controls wait for a press.
    expect(lines.getByText(/shipped 5, held 5/)).toBeInTheDocument();
    expect(lines.queryByRole("button", { name: /^Edit/ })).toBeNull();
    await user.click(within(shipped!).getByRole("button"));
    expect(
      lines.getByRole("button", { name: "Edit line Raspberry syrup" }),
    ).toBeInTheDocument();
    // Part of the first line has gone out, so only the second can go.
    expect(lines.queryByRole("button", { name: /^Remove/ })).toBeNull();
    await user.click(within(untouched!).getByRole("button"));
    await user.click(
      lines.getByRole("button", { name: "Remove line Cherry syrup" }),
    );
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(lines.getByTestId("order-total")).toHaveTextContent("€100.00");
    await user.click(lines.getByRole("button", { name: "Add lines" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("keeps the money, the documents and the empty details in frames", async () => {
    mockPhoneViewport();
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({
          ...order,
          payments: [
            {
              id: "payment-1",
              paid_on: "2026-12-02",
              amount: "20.00",
              method: "cash",
              note: "advance",
            },
          ],
        }),
      ),
    );
    const user = renderOrder();

    const payments = within(await screen.findByTestId("order-payments"));
    expect(payments.getByTestId("order-payment")).toHaveTextContent(
      /Cash · advance.*€20\.00/,
    );
    // Owed now is a figure at the top, said once.
    expect(payments.queryByText("Owed now")).toBeNull();
    expect(screen.getAllByText("Owed now")).toHaveLength(1);
    expect(
      within(screen.getByTestId("order-documents")).getByRole("link", {
        name: /WZ\/2026\/0001/,
      }),
    ).toHaveAttribute(
      "href",
      "/warehouse/documents/66666666-6666-4666-8666-666666666666",
    );
    const details = within(screen.getByTestId("order-fields"));
    expect(details.queryByText("Delivery address")).toBeNull();
    await user.click(details.getByRole("button", { name: /empty fields/ }));
    expect(details.getByText("Delivery address")).toBeInTheDocument();
  });
});

describe("marking an order as paid", () => {
  const serveOrder = (changes: Record<string, unknown>) =>
    server.use(
      http.get("/api/v1/sales/orders/:id", () =>
        HttpResponse.json({ ...order, documents: [], ...changes }),
      ),
    );
  const open = () =>
    renderPage(
      <OrderDetailPage />,
      `/sales/orders/${ORDER_ID}`,
      "/sales/orders/:id",
    );
  const due = { money: { ...money, rest_to_pay: "61.50" } };

  it.each(["desktop", "phone"])(
    "takes one press on a %s and sends no amount",
    async (screenKind) => {
      if (screenKind === "phone") mockPhoneViewport();
      let sent: unknown;
      serveOrder(due);
      server.use(
        http.post("/api/v1/sales/orders/:id/mark-paid", async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json({}, { status: 201 });
        }),
      );
      const user = open();

      await user.click(
        await screen.findByRole("button", { name: "Mark as paid" }),
      );

      await waitFor(() => expect(sent).toEqual({ version: order.version }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
  );

  it.each<[string, Record<string, unknown>, string[]]>([
    [
      "nothing is missing",
      { money: { ...money, rest_to_pay: "0.00" } },
      ["sales:read", "sales:write"],
    ],
    [
      "the order is still an offer",
      { ...due, status: "OFFER", shipping_state: "offer" },
      ["sales:read", "sales:write"],
    ],
    ["the reader may only look", due, ["sales:read"]],
  ])("is not offered when %s", async (_, changes, permissions) => {
    signInWith(permissions);
    serveOrder(changes);
    open();

    await screen.findByText("Cafe Rose");
    expect(
      screen.queryByRole("button", { name: "Mark as paid" }),
    ).not.toBeInTheDocument();
  });
});

describe("a confirmed order whose goods are not in stock", () => {
  it.each(["desktop", "phone"])(
    "offers no hand-over on a %s",
    async (screenKind) => {
      if (screenKind === "phone") mockPhoneViewport();
      server.use(
        http.get("/api/v1/sales/orders/:id", () =>
          HttpResponse.json({
            ...order,
            shipping_state: "confirmed",
            money: { ...money, shipped_gross: "0.00", owed_now: "0.00" },
            documents: [],
            lines: [
              {
                ...line,
                quantity_shipped: "0",
                quantity_reserved: "0.000",
                reserve_state: "none",
              },
            ],
          }),
        ),
      );
      const user = renderPage(
        <OrderDetailPage />,
        `/sales/orders/${ORDER_ID}`,
        "/sales/orders/:id",
      );
      // A phone keeps the steps that are not due behind the menu.
      if (screenKind === "phone") {
        await user.click(
          (await screen.findAllByRole("button", { name: "More actions" }))[0]!,
        );
      }

      await screen.findByRole("button", { name: "Edit details" });
      expect(
        screen.queryByRole("button", { name: /hand over/i, hidden: true }),
      ).toBeNull();
    },
  );
});
