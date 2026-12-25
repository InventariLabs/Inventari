import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { addDays, format } from "date-fns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { mockPhoneViewport } from "@/test/viewport";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";

import OrderDetailPage from "../pages/OrderDetailPage";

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

const toMake = {
  quantity: "2.000",
  blocked: null as string | null,
  needs_expiry: false,
  expiry_date: null as string | null,
};

const cake = {
  id: LINE_ID,
  line_number: 1,
  product_template_id: "11111111-1111-4111-8111-111111111111",
  name: "Birthday cake",
  is_stock: true,
  quantity: "3.000",
  uom_id: null,
  list_price: "200.000000",
  price_source: "base",
  price_source_name: null,
  discount_percent: "0",
  unit_price: "200.00",
  tax_rate: "0",
  promised_date: null,
  line_net: "600.00",
  line_tax: "0.00",
  line_gross: "600.00",
  quantity_shipped: "0.000",
  quantity_returned: "0.000",
  quantity_reserved: "0.000",
  note: null,
  reserve_state: "none",
  goods_available: null as string | null,
  locked_reason: null,
  promises: [] as unknown[],
  to_make: toMake as typeof toMake | null,
};

const order = {
  id: ORDER_ID,
  number: "SO/2026/001",
  status: "CONFIRMED",
  urgent: false,
  shipping_state: "confirmed",
  origin: "typed",
  partner_id: null,
  partner_name: "Anna",
  promised_date: null,
  customer_reference: null,
  delivery_address: null,
  payment_terms_days: null,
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
    total_net: "600.00",
    total_tax: "0.00",
    total_gross: "600.00",
    paid: "50.00",
    shipped_gross: "0.00",
    owed_now: "0.00",
    left_to_pay: "550.00",
    balance_to_return: "0.00",
    payment_state: "partial",
    due_on: null,
  },
  lines: [cake],
  documents: [] as unknown[],
  payments: [],
  invoice_records: [],
};

function openOrder(shown: typeof order) {
  server.use(
    http.get("/api/v1/sales/orders/:id", () => HttpResponse.json(shown)),
  );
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
        <MemoryRouter initialEntries={[`/sales/orders/${ORDER_ID}`]}>
          <HeaderHost>
            <Routes>
              <Route path="/sales/orders/:id" element={<OrderDetailPage />} />
            </Routes>
          </HeaderHost>
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const withLine = (changes: Partial<typeof cake>) => ({
  ...order,
  lines: [{ ...cake, ...changes }],
});

const cheesecake = {
  ...cake,
  id: "77777777-7777-4777-8777-777777777777",
  line_number: 2,
  product_template_id: "22222222-2222-4222-8222-222222222222",
  name: "Cheesecake",
};

/** The cake of the order, and a cheesecake another source is to bring. */
const withCheesecake = (
  changes: Partial<typeof toMake>,
  promises: unknown[] = [],
) => ({
  ...order,
  lines: [
    cake,
    { ...cheesecake, promises, to_make: { ...toMake, ...changes } },
  ],
});

const promised = (quantity: string, status: "open" | "lost") => ({
  id: `88888888-8888-4888-8888-${status === "open" ? "1" : "2"}00000000000`,
  source_type: "run",
  source_id: "99999999-9999-4999-8999-999999999999",
  source_number: "PR/2026/0001",
  quantity,
  expected_date: format(addDays(new Date(), 2), "yyyy-MM-dd"),
  previous_date: null,
  missing: null,
  change: status === "lost" ? "cancelled" : null,
  status,
});

const sentHandovers = () => {
  const sent: Array<{ body: unknown; key: string | null }> = [];
  server.use(
    http.post("/api/v1/sales/orders/:id/handover", async ({ request }) => {
      sent.push({
        body: await request.json(),
        key: request.headers.get("Idempotency-Key"),
      });
      return HttpResponse.json(order);
    }),
  );
  return sent;
};

beforeEach(() => {
  signInWith(["sales:read", "sales:write", "warehouse:write"]);
  withModules("sales", "warehouse", "maker");
});

afterEach(() => {
  signOut();
});

describe("goods made to order", () => {
  it("shows what comes in and what goes out before it writes them", async () => {
    const sent = sentHandovers();
    const user = openOrder(order);
    await user.click(
      await screen.findByRole("button", { name: "Made, hand over" }),
    );
    const sheet = await screen.findByRole("dialog", {
      name: "Made, hand over",
    });
    expect(
      within(
        within(sheet).getByRole("list", {
          name: "Comes in: made for this order",
        }),
      ).getByRole("listitem"),
    ).toHaveTextContent(/Birthday cake2$/);
    expect(
      within(
        within(sheet).getByRole("list", { name: "Goes out to the customer" }),
      ).getByRole("listitem"),
    ).toHaveTextContent(/Birthday cake3$/);
    expect(sent).toHaveLength(0);

    await user.click(
      within(sheet).getByRole("button", { name: "Record and hand over" }),
    );
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({
      version: 3,
      made: [{ line_id: LINE_ID, quantity: "2.000", expiry_date: null }],
    });
    expect(sent[0]!.key).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("sends the same key again when the first answer was lost", async () => {
    const keys: Array<string | null> = [];
    const user = openOrder(order);
    server.use(
      http.post("/api/v1/sales/orders/:id/handover", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        return keys.length === 1
          ? HttpResponse.error()
          : HttpResponse.json(order);
      }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Made, hand over" }),
    );
    const save = await screen.findByRole("button", {
      name: "Record and hand over",
    });
    await user.click(save);
    await waitFor(() => expect(keys).toHaveLength(1));
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[1]).toBe(keys[0]);
  });

  it("asks for an expiry date where the goods need one", async () => {
    const suggested = format(addDays(new Date(), 5), "yyyy-MM-dd");
    const chosen = format(addDays(new Date(), 6), "yyyy-MM-dd");
    const sent = sentHandovers();
    const user = openOrder(
      withLine({
        to_make: { ...toMake, needs_expiry: true, expiry_date: suggested },
      }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Made, hand over" }),
    );
    const day = await screen.findByLabelText("Expiry date: Birthday cake");
    expect(day).toHaveValue(suggested);
    await user.clear(day);
    const save = screen.getByRole("button", { name: "Record and hand over" });
    expect(save).toBeDisabled();
    await user.type(day, chosen);
    await user.click(save);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toMatchObject({
      made: [{ expiry_date: chosen }],
    });
  });

  it("sends a product with a recipe to production instead", async () => {
    signInWith(["sales:read", "sales:write", "warehouse:write", "maker:write"]);
    server.use(
      http.get("/api/v1/sales/supply", () =>
        HttpResponse.json({ available: "0", sources: [], can_plan_run: true }),
      ),
    );
    const user = openOrder(
      withLine({ to_make: { ...toMake, blocked: "recipe" } }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Made, hand over" }),
    );
    expect(
      await screen.findByText(/Birthday cake has a recipe/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Record and hand over" }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Plan a run: Birthday cake" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Source for Birthday cake" }),
    ).toBeInTheDocument();
    expect(await screen.findByLabelText("Quantity")).toHaveValue("2");
  });

  it("lists goods without a recipe beside the one production makes", async () => {
    signInWith(["sales:read", "sales:write", "warehouse:write", "maker:write"]);
    const user = openOrder(withCheesecake({ blocked: "recipe" }));
    await user.click(
      await screen.findByRole("button", { name: "Made, hand over" }),
    );
    const sheet = await screen.findByRole("dialog", {
      name: "Made, hand over",
    });
    expect(
      within(sheet).getByRole("button", { name: "Plan a run: Cheesecake" }),
    ).toBeInTheDocument();
    expect(
      within(
        within(sheet).getByRole("list", {
          name: "Waits for the rest of the order",
        }),
      ).getByRole("listitem"),
    ).toHaveTextContent(/Birthday cake2$/);
    expect(
      within(sheet).queryByRole("button", { name: "Record and hand over" }),
    ).not.toBeInTheDocument();
  });

  it("says who plans the run to a person who may not", async () => {
    const user = openOrder(withCheesecake({ blocked: "recipe" }));
    await user.click(
      await screen.findByRole("button", { name: "Made, hand over" }),
    );
    expect(
      await screen.findByText(/A person with access to production/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Plan a run/ }),
    ).not.toBeInTheDocument();
  });

  it("stays on the order while a planned run is to bring part of it", async () => {
    server.use(
      http.get("/api/v1/sales/supply", () =>
        HttpResponse.json({ available: "0", sources: [], can_plan_run: true }),
      ),
    );
    const user = openOrder(
      withCheesecake({ blocked: "promise", quantity: "3.000" }, [
        promised("1.000", "open"),
        promised("1.000", "lost"),
      ]),
    );
    await user.click(
      await screen.findByRole("button", { name: "Made, hand over" }),
    );
    const sheet = await screen.findByRole("dialog", {
      name: "Made, hand over",
    });
    expect(
      within(sheet).getByText("Cheesecake, 3: the order waits for these goods"),
    ).toBeInTheDocument();
    expect(within(sheet).getAllByText(/from run PR\/2026\/0001/)).toHaveLength(
      1,
    );
    expect(
      within(sheet).getByRole("list", {
        name: "Waits for the rest of the order",
      }),
    ).toHaveTextContent(/Birthday cake2$/);
    expect(
      within(sheet).queryByRole("button", { name: "Record and hand over" }),
    ).not.toBeInTheDocument();
    // Nobody was asked for the other two.
    await user.click(
      within(sheet).getByRole("button", { name: "Find a source for 2" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Source for Cheesecake" }),
    ).toBeInTheDocument();
  });

  it("records only what was made once the run has brought the rest", async () => {
    const sent = sentHandovers();
    const user = openOrder({
      ...order,
      lines: [
        cake,
        { ...cheesecake, quantity_reserved: "3.000", to_make: null },
      ],
    });
    await user.click(
      await screen.findByRole("button", { name: "Made, hand over" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Record and hand over" }),
    );
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toMatchObject({
      made: [{ line_id: LINE_ID, quantity: "2.000" }],
    });
  });

  it("leaves a phone's bar to the step that is due while it only waits", async () => {
    const realMatchMedia = vi.mocked(window.matchMedia).getMockImplementation();
    mockPhoneViewport();
    try {
      const waits = withCheesecake({ blocked: "promise" }, [
        promised("2.000", "open"),
      ]);
      const user = openOrder({
        ...waits,
        money: { ...order.money, owed_now: "10.00" },
      });
      const bar = await screen.findByTestId("action-bar");
      expect(
        within(bar)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual(["Record a payment"]);
      await user.click(screen.getByRole("button", { name: "More actions" }));
      expect(await screen.findByText("Made, hand over")).toBeInTheDocument();
    } finally {
      vi.mocked(window.matchMedia).mockImplementation(realMatchMedia!);
    }
  });

  it.each([
    ["the person may not post stock", ["sales:read", "sales:write"], order],
    [
      "a run or a delivery is to bring the goods",
      ["sales:read", "sales:write", "warehouse:write"],
      withLine({ to_make: { ...toMake, blocked: "promise" } }),
    ],
    [
      "every missing line is promised",
      ["sales:read", "sales:write", "warehouse:write"],
      {
        ...order,
        lines: [cake, cheesecake].map((line) => ({
          ...line,
          to_make: { ...toMake, blocked: "promise" },
        })),
      },
    ],
    [
      "nothing is missing",
      ["sales:read", "sales:write", "warehouse:write"],
      withLine({ to_make: null }),
    ],
  ])("is not offered when %s", async (_why, permissions, shown) => {
    signInWith(permissions);
    openOrder(shown);
    expect(await screen.findByText("Birthday cake")).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "Edit details" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Made, hand over" }),
    ).not.toBeInTheDocument();
  });

  it("stands in the bar of a phone, beside a hand-over of what is there", async () => {
    const realMatchMedia = vi.mocked(window.matchMedia).getMockImplementation();
    mockPhoneViewport();
    try {
      openOrder(withLine({ quantity_reserved: "1.000" }));
      const bar = (
        await screen.findByRole("button", { name: "Made, hand over" })
      ).parentElement!;
      expect(
        within(bar)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual(["Made, hand over", "Hand over the order"]);
    } finally {
      vi.mocked(window.matchMedia).mockImplementation(realMatchMedia!);
    }
  });
});

describe("the money of an order", () => {
  it("says what is left on the whole order before anything ships", async () => {
    openOrder(order);
    const left = await screen.findByText("Left to pay on the whole order");
    expect(left.nextElementSibling).toHaveTextContent("550.00");
    expect(screen.getByText("Owed now").nextElementSibling).toHaveTextContent(
      "0.00",
    );
  });

  it("names one figure once what is left is owed now", async () => {
    openOrder({
      ...order,
      money: { ...order.money, shipped_gross: "600.00", owed_now: "550.00" },
    });
    expect(
      (await screen.findByText("Owed now")).nextElementSibling,
    ).toHaveTextContent("550.00");
    expect(
      screen.queryByText("Left to pay on the whole order"),
    ).not.toBeInTheDocument();
  });

  it("lists the receipt of made goods among the documents", async () => {
    openOrder({
      ...order,
      documents: [
        {
          document_id: "66666666-6666-4666-8666-666666666666",
          number: "IPR/2026/0001",
          status: "COMPLETED",
          held_by: null,
          state: "made",
        },
      ],
    });
    expect(await screen.findByText("Made for the order")).toBeInTheDocument();
  });
});
