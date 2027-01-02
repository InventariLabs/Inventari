import React from "react";
import {
  fireEvent,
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
import { toast } from "sonner";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { mockPhoneViewport } from "@/test/viewport";
import { withModules } from "@/test/moduleList";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { onePage } from "@/test/mocks/page";
import { withLanguage } from "@/test/mocks/i18n";
import { settle } from "@/test/time";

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

/** One product of the waiting order, with what the shelf has of it. */
const PRODUCTS = [
  { key: "jam", name: "Strawberry jam", asked: "24.000", free: "12.000" },
  { key: "cherry", name: "Cherry jam", asked: "6.000", free: "20.000" },
  { key: "syrup", name: "Elder syrup", asked: "12.000", free: "0.000" },
];

const line = (product: (typeof PRODUCTS)[number], quantity: string) => ({
  id: `line-${product.key}`,
  line_number: 1,
  product_template_id: `product-${product.key}`,
  name: product.name,
  is_stock: true,
  quantity,
  uom_id: null,
  unit: "pcs",
  unit_price: "10.00",
  discount_percent: "0",
  tax_rate: "5",
  price_source: "list_row",
  price_source_name: "Cafes",
  line_net: "240.00",
  line_tax: "12.00",
  line_gross: "252.00",
  quantity_shipped: "0.000",
  quantity_reserved: "0.000",
  quantity_returned: "0.000",
});

const waiting = {
  id: ORDER_ID,
  number: "ZK/2026/045",
  status: "AWAITING",
  shipping_state: "awaiting",
  origin: "link",
  urgent: false,
  partner_id: "partner-1",
  partner_name: "Cafe Rose",
  partner_email: "cafe@example.com",
  partner_phone: "+48 600 100 200",
  mails_customer: true,
  promised_date: "2026-12-07",
  customer_reference: null,
  delivery_address: "3 Linden Street",
  payment_terms_days: 14,
  currency: null,
  exchange_rate: null,
  dispatch_location_id: null,
  version: 1,
  ended_by: null,
  ended_by_name: null,
  ended_reason: null,
  ended_at: null,
  confirmed_at: null,
  created_at: "2026-12-04T10:14:00Z",
  late: false,
  money: {
    total_net: "458.46",
    total_tax: "22.92",
    total_gross: "481.38",
    paid: "0.00",
    shipped_gross: "0.00",
    owed_now: "0.00",
    balance_to_return: "0.00",
    payment_state: "unpaid",
    due_on: null,
  },
  lines: PRODUCTS.map((product) => line(product, product.asked)),
  documents: [],
  payments: [],
  invoice_records: [],
  same_as: null,
  asked: {
    wanted_date: "2026-12-07",
    customer_reference: null,
    note: "Before nine, please.",
    total_gross: "645.81",
    lines: PRODUCTS.map((product) => ({
      line_id: `line-${product.key}`,
      product_template_id: `product-${product.key}`,
      name: product.name,
      quantity: product.asked,
      unit: "pcs",
      price_from_quantity: product.key === "syrup" ? "12" : null,
    })),
  },
  history: [
    {
      at: "2026-12-04T10:14:30Z",
      kind: "receipt_mailed",
      email: "cafe@example.com",
    },
    {
      at: "2026-12-04T10:15:00Z",
      kind: "team_notified",
      names: ["Dorothy", "Kamil"],
      email: "orders@example.com",
    },
  ],
};

interface Sent {
  method: string;
  path: string;
  body: Record<string, unknown>;
}

/** The waiting order behind the API, recording what the screen writes. */
function serve(order: object = waiting, place: string | null = null) {
  const sent: Sent[] = [];
  let version = 1;
  const record = async ({ request }: { request: Request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    sent.push({
      method: request.method,
      path: new URL(request.url).pathname.split(ORDER_ID)[1] ?? "",
      body,
    });
    version += 1;
    return HttpResponse.json({ ...order, version });
  };
  server.use(
    http.get("/api/v1/sales/orders/:id", () => HttpResponse.json(order)),
    http.get("/api/v1/sales/supply", ({ request }) => {
      const id = new URL(request.url).searchParams.get("product_template_id");
      const product = PRODUCTS.find((p) => id === `product-${p.key}`);
      return HttpResponse.json({
        dispatch_location_id: place,
        available: product?.free ?? "0",
        sources: [],
      });
    }),
    http.patch("/api/v1/sales/orders/:id/lines/:lineId", record),
    http.patch("/api/v1/sales/orders/:id", record),
    http.post("/api/v1/sales/orders/:id/confirm", record),
    http.post("/api/v1/sales/orders/:id/refuse", record),
    http.post("/api/v1/sales/orders/:id/lines", record),
  );
  return sent;
}

function renderPage(element: React.ReactElement, route: string, path: string) {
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
            <Routes>
              <Route path={path} element={element} />
            </Routes>
          </HeaderHost>
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const renderOrder = () =>
  renderPage(
    <OrderDetailPage />,
    `/sales/orders/${ORDER_ID}`,
    "/sales/orders/:id",
  );

beforeEach(() => {
  vi.mocked(toast.error).mockClear();
  signInWith(["sales:read", "sales:write"]);
  withModules("sales", "warehouse", "partners");
  server.use(
    http.get("/api/v1/sales/price-lists", () => HttpResponse.json(onePage([]))),
  );
});

afterEach(() => {
  signOut();
});

describe("a customer's waiting order", () => {
  it("shows what was asked beside what will be confirmed, with the history", async () => {
    serve();
    renderOrder();
    expect(
      await screen.findByRole("button", { name: "Confirm and reserve" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refuse" })).toBeInTheDocument();
    expect(screen.getByText("The customer wants it on")).toBeInTheDocument();
    expect(screen.getByLabelText("Delivery date")).toHaveValue("2026-12-07");
    expect(
      screen.queryByText("not what the customer asked"),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("You confirm: Strawberry jam")).toHaveValue(
      "24",
    );
    expect(screen.getByText("24 pcs.")).toBeInTheDocument();
    expect(screen.getByText("price from 12 pcs.")).toBeInTheDocument();
    expect(screen.getByText("The customer sent")).toBeInTheDocument();
    expect(screen.getByText(/645\.81/)).toBeInTheDocument();
    expect(
      await screen.findByText("12 pcs. available, 12 pcs. short."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("None available and nothing planned"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Only 12 pcs." }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "12 pcs. waits for stock" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "Waits for stock" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "Remove line Elder syrup" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/24 pcs\. × Strawberry jam, 6 pcs\. × Cherry jam/, {
        selector: "li span",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/cafe@example\.com/)).toBeInTheDocument();
    expect(
      screen.getByText(
        /Notified: Dorothy, Kamil · mail to orders@example\.com/,
      ),
    ).toBeInTheDocument();
  });

  it("writes asked and taken-off quantities with the reader's unit word", async () => {
    const withoutCherry = {
      ...waiting,
      lines: waiting.lines.filter((item) => item.id !== "line-cherry"),
    };
    await withLanguage("pl", async () => {
      serve(withoutCherry);
      renderOrder();
      expect(await screen.findByText("24 szt.")).toBeInTheDocument();
      expect(
        await screen.findByText(/Klient prosił: 6 szt\./),
      ).toBeInTheDocument();
      expect(screen.queryByText(/pcs/)).not.toBeInTheDocument();
    });
  });

  it("writes decimals with the reader's mark on the order, its history and the refuse dialog", async () => {
    const fractional = {
      ...waiting,
      lines: [line(PRODUCTS[0], "2.500")],
      asked: {
        ...waiting.asked,
        lines: [
          {
            ...waiting.asked.lines[0],
            quantity: "2.500",
            price_from_quantity: "12.500",
          },
        ],
      },
    };
    await withLanguage("pl", async () => {
      serve(fractional, "shelf-1");
      const user = renderOrder();
      expect(await screen.findByText("2,5 szt.")).toBeInTheDocument();
      expect(screen.getByText("próg od 12,5 szt.")).toBeInTheDocument();
      expect(
        await screen.findByText(
          "Dostępne 12 szt. na stanie, rezerwuję 2,5 szt. na to zamówienie.",
        ),
      ).toBeInTheDocument();
      expect(screen.getByLabelText("Potwierdzasz: Strawberry jam")).toHaveValue(
        "2,5",
      );
      expect(
        screen.getByText(/2,5 szt\. × Strawberry jam/),
      ).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Odmów" }));
      const dialog = screen.getByRole("dialog");
      expect(
        within(dialog).getByText(/2,5 szt\. × Strawberry jam/),
      ).toBeInTheDocument();
      expect(screen.queryByText(/2\.5|12\.5/)).not.toBeInTheDocument();
    });
  });

  it("shows the payment terms without naming a method nobody agreed", async () => {
    serve();
    renderOrder();
    await screen.findByRole("button", { name: "Confirm and reserve" });
    expect(screen.getByText("14 days from shipment")).toBeInTheDocument();
    expect(screen.queryByText(/Bank transfer/)).not.toBeInTheDocument();
  });

  it("labels the quantity to confirm on each line, beside what was asked", async () => {
    serve();
    renderOrder();
    await screen.findByRole("button", { name: "Confirm and reserve" });
    const row = screen
      .getAllByRole("listitem")
      .find((item) => item.textContent?.includes("Strawberry jam"));
    expect(row).toBeDefined();
    expect(within(row!).getByText("Customer asked:")).toBeInTheDocument();
    expect(within(row!).getByText("You confirm:")).toBeInTheDocument();
    expect(
      within(row!).getByLabelText("You confirm: Strawberry jam"),
    ).toBeInTheDocument();
  });

  it("marks a promised day that is not the wanted one", async () => {
    serve({ ...waiting, promised_date: "2026-12-09" });
    renderOrder();
    expect(
      await screen.findByText("not what the customer asked"),
    ).toBeInTheDocument();
  });

  it("centres each quantity field with the rest of its line", async () => {
    serve();
    renderOrder();

    const field = await screen.findByLabelText("You confirm: Strawberry jam");
    const grid = field.closest("li")?.querySelector("div");
    expect(grid).toHaveClass("lg:items-center");
    expect(grid).not.toHaveClass("lg:items-start");
  });

  it("stores what was typed before it confirms, on the version that left", async () => {
    const sent = serve();
    const user = renderOrder();
    const field = await screen.findByLabelText("You confirm: Cherry jam");
    await user.clear(field);
    await user.type(field, "4");
    await user.click(
      screen.getByRole("button", { name: "Confirm and reserve" }),
    );
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).toMatchObject({
      path: "/lines/line-cherry",
      body: { version: 1, quantity: "4" },
    });
    expect(sent[1]).toMatchObject({ path: "/confirm", body: { version: 2 } });
  });

  it("does not confirm when a change could not be stored", async () => {
    const sent = serve();
    let refused = false;
    server.use(
      http.patch("/api/v1/sales/orders/:id/lines/:lineId", () => {
        refused = true;
        return HttpResponse.json({ detail: "no" }, { status: 409 });
      }),
    );
    const user = renderOrder();
    await user.click(
      await screen.findByRole("button", { name: "Only 12 pcs." }),
    );
    await user.click(
      screen.getByRole("button", { name: "Confirm and reserve" }),
    );
    await waitFor(() => expect(refused).toBe(true));
    await settle();
    expect(sent).toEqual([]);
  });

  /** Refuses the first `times` line saves, then records the rest as `serve` does. */
  const refuseLineSaves = (sent: Sent[], times: number) => {
    let left = times;
    server.use(
      http.patch(
        "/api/v1/sales/orders/:id/lines/:lineId",
        async ({ request, params }) => {
          if (left > 0) {
            left -= 1;
            return HttpResponse.json({ detail: "boom" }, { status: 500 });
          }
          const body = (await request.json()) as Record<string, unknown>;
          sent.push({
            method: "PATCH",
            path: `/lines/${String(params.lineId)}`,
            body,
          });
          return HttpResponse.json({ ...waiting, version: sent.length + 1 });
        },
      ),
    );
  };
  const confirmButton = () =>
    screen.getByRole("button", { name: "Confirm and reserve" });
  const cherryBox = () => screen.findByLabelText("You confirm: Cherry jam");

  it("says a quantity was not saved, and the next confirm saves it first", async () => {
    const sent = serve();
    refuseLineSaves(sent, 1);
    const user = renderOrder();
    const field = await cherryBox();
    await user.clear(field);
    await user.type(field, "4");
    await user.tab();

    const note = "Not saved. The order still has 6 pcs.";
    expect(await screen.findByText(note)).toBeInTheDocument();
    expect(field).toHaveValue("4");
    expect(sent).toEqual([]);

    await user.click(confirmButton());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).toMatchObject({
      path: "/lines/line-cherry",
      body: { quantity: "4" },
    });
    expect(sent[1]).toMatchObject({ path: "/confirm", body: { version: 2 } });
    expect(screen.queryByText(note)).not.toBeInTheDocument();
  });

  it("confirms nothing while the quantity in the box cannot be saved", async () => {
    const sent = serve();
    refuseLineSaves(sent, 2);
    const user = renderOrder();
    const field = await cherryBox();
    await user.clear(field);
    await user.type(field, "4");
    await user.tab();
    await screen.findByText(/^Not saved/);

    await user.click(confirmButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    await settle();
    expect(sent).toEqual([]);
    expect(field).toHaveValue("4");
    expect(confirmButton()).toBeEnabled();
  });

  it("sends nothing more once the box is back on what the order holds", async () => {
    const sent = serve();
    refuseLineSaves(sent, 1);
    const user = renderOrder();
    const field = await cherryBox();
    await user.clear(field);
    await user.type(field, "4");
    await user.tab();
    await screen.findByText(/^Not saved/);

    await user.clear(field);
    await user.type(field, "6");
    await user.tab();
    expect(screen.queryByText(/^Not saved/)).not.toBeInTheDocument();
    await user.click(confirmButton());
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ path: "/confirm" });
  });

  it("confirms the last quantity typed, also when it is typed back before the first is saved", async () => {
    const sent = serve();
    const user = renderOrder();
    const field = await cherryBox();
    await user.clear(field);
    await user.type(field, "4");
    await user.tab();
    await user.clear(field);
    await user.type(field, "6");
    await user.click(confirmButton());

    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent.map(({ path, body }) => body.quantity ?? path)).toEqual([
      "4",
      "6",
      "/confirm",
    ]);
  });

  it("keeps a promised day that was not saved and sends it with the next confirm", async () => {
    const sent = serve();
    let refused = 0;
    server.use(
      http.patch(
        "/api/v1/sales/orders/:id",
        () => {
          refused += 1;
          return HttpResponse.json({ detail: "boom" }, { status: 500 });
        },
        { once: true },
      ),
    );
    const user = renderOrder();
    const day = await screen.findByLabelText("Delivery date");
    fireEvent.change(day, { target: { value: "2026-12-09" } });
    await waitFor(() => expect(refused).toBe(1));
    await settle();
    expect(day).toHaveValue("2026-12-09");

    await user.click(confirmButton());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).toMatchObject({ body: { promised_date: "2026-12-09" } });
    expect(sent[1]).toMatchObject({ path: "/confirm" });
  });

  it("keeps a rate of three decimals when German leaves its box unchanged", async () => {
    await withLanguage("de", async () => {
      const sent = serve({
        ...waiting,
        currency: "EUR",
        exchange_rate: "4.125",
      });
      const user = renderOrder();
      const rate = await screen.findByLabelText(/EUR/);
      expect(rate).toHaveValue("4,125");
      await user.click(rate);
      await user.tab();
      await settle();
      expect(sent).toEqual([]);

      await user.clear(rate);
      await user.type(rate, "4,5");
      await user.tab();
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]).toMatchObject({ body: { exchange_rate: "4.5" } });
    });
  });

  it("does not confirm while a quantity cannot be read", async () => {
    const sent = serve();
    const user = renderOrder();
    const field = await screen.findByLabelText("You confirm: Cherry jam");
    const confirm = screen.getByRole("button", { name: "Confirm and reserve" });
    await user.clear(field);
    await user.type(field, "1,250");
    await user.click(confirm);
    await settle();

    expect(field).toHaveValue("1,250");
    expect(sent).toEqual([]);
    expect(toast.error).toHaveBeenCalledWith(
      "Write the number like 1200.5, without a thousands separator.",
    );

    await user.clear(field);
    await user.type(field, "1250");
    await user.click(confirm);
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).toMatchObject({ body: { quantity: "1250" } });
  });

  it("promises to reserve only once it is known where the goods ship from", async () => {
    serve();
    renderOrder();
    expect(
      await screen.findByText(
        "20 pcs. available now. How much is reserved depends on where you ship from.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/will be reserved/)).not.toBeInTheDocument();
  });

  it("says how much will be reserved where the place is known", async () => {
    serve(waiting, "shelf-1");
    renderOrder();
    expect(
      await screen.findByText(
        "20 pcs. available now, 6 pcs. will be reserved.",
      ),
    ).toBeInTheDocument();
  });

  it("says so when the stock cannot be read, rather than showing none", async () => {
    serve();
    server.use(
      http.get("/api/v1/sales/supply", () =>
        HttpResponse.json({ detail: "boom" }, { status: 500 }),
      ),
    );
    renderOrder();
    expect(
      await screen.findAllByText("The stock could not be read."),
    ).not.toHaveLength(0);
    expect(
      screen.queryByRole("button", { name: /waits for stock/i }),
    ).not.toBeInTheDocument();
  });

  it("adds a delivery line that is not goods", async () => {
    const sent = serve();
    const user = renderOrder();
    await user.click(
      await screen.findByRole("button", { name: "Add delivery" }),
    );
    const dialog = screen.getByRole("dialog");
    await user.type(
      within(dialog).getByLabelText("Delivery price before tax"),
      "15.50",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Add delivery" }),
    );
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      path: "/lines",
      body: {
        name: "Delivery",
        is_stock: false,
        quantity: "1",
        unit_price: "15.50",
      },
    });
  });

  it("is refused only with a reason, which a quick reason writes", async () => {
    const sent = serve({
      ...waiting,
      same_as: {
        id: "other",
        number: "ZK/2026/044",
        created_at: "2026-12-04T09:48:00Z",
      },
    });
    const user = renderOrder();
    await user.click(await screen.findByRole("button", { name: "Refuse" }));
    const dialog = screen.getByRole("dialog");
    const send = within(dialog).getByRole("button", {
      name: "Refuse and tell the customer",
    });
    expect(send).toBeDisabled();
    // A quick reason only writes the text, also when there is one already:
    // nothing is sent until asked.
    await user.click(
      within(dialog).getByRole("button", { name: "Another reason" }),
    );
    await user.click(
      within(dialog).getByRole("button", {
        name: "We do not deliver that day",
      }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "It came twice" }),
    );
    const reason =
      "The same as ZK/2026/044, it came twice. We are handling that one.";
    expect(within(dialog).getByRole("textbox")).toHaveValue(reason);
    await settle();
    expect(sent).toEqual([]);
    await user.click(send);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      path: "/refuse",
      body: { version: 1, reason },
    });
  });

  it("keeps the sheet and says nothing reached the customer when refusing fails", async () => {
    serve();
    server.use(
      http.post("/api/v1/sales/orders/:id/refuse", () =>
        HttpResponse.json({ detail: "boom" }, { status: 500 }),
      ),
    );
    const user = renderOrder();
    await user.click(await screen.findByRole("button", { name: "Refuse" }));
    const dialog = screen.getByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "It came twice" }),
    );
    await user.click(
      within(dialog).getByRole("button", {
        name: "Refuse and tell the customer",
      }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The refusal was not saved, and the customer was not told.",
    );
  });

  it("says who refused it, and why, once refused", async () => {
    serve({
      ...waiting,
      status: "CANCELLED",
      shipping_state: "cancelled",
      ended_by: "seller",
      ended_by_name: "Dorothy",
      ended_reason: "It came twice.",
      ended_at: "2026-12-04T10:40:00Z",
    });
    renderOrder();
    expect(
      await screen.findByText("Refused by Dorothy: It came twice."),
    ).toBeInTheDocument();
  });

  it("tells the seller to phone or text a link customer with no e-mail address", async () => {
    serve({
      ...waiting,
      partner_email: null,
      mails_customer: false,
      partner_phone: "+48 600 100 200",
    });
    const user = renderOrder();
    const hint = await screen.findByRole("note");
    expect(hint).toHaveTextContent(
      "This customer has no e-mail address. Let them know by phone or text message: +48 600 100 200.",
    );
    expect(screen.queryByText(/e-mails the customer/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Confirm and reserve" }),
    ).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Refuse" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/on their page/)).not.toHaveTextContent(
      "e-mail",
    );
  });

  it("suggests phone or text message even without a number on file", async () => {
    serve({
      ...waiting,
      partner_email: null,
      mails_customer: false,
      partner_phone: null,
    });
    renderOrder();
    const hint = await screen.findByRole("note");
    expect(hint).toHaveTextContent(
      "This customer has no e-mail address. Let them know by phone or text message.",
    );
    expect(hint).not.toHaveTextContent(":");
  });

  it("shows the no-e-mail hint on a link order after it is confirmed", async () => {
    serve({
      ...waiting,
      status: "CONFIRMED",
      shipping_state: "confirmed",
      partner_email: null,
      mails_customer: false,
      partner_phone: "+48 600 100 200",
    });
    renderOrder();
    expect(await screen.findByRole("note")).toHaveTextContent(
      "+48 600 100 200",
    );
  });

  it("shows the no-e-mail hint on a link order after it is refused", async () => {
    serve({
      ...waiting,
      status: "CANCELLED",
      shipping_state: "cancelled",
      ended_by: "seller",
      ended_by_name: "Dorothy",
      ended_reason: "It came twice.",
      ended_at: "2026-12-04T10:40:00Z",
      partner_email: null,
      mails_customer: false,
      partner_phone: "+48 600 100 200",
    });
    renderOrder();
    expect(await screen.findByRole("note")).toHaveTextContent(
      "+48 600 100 200",
    );
  });

  it("claims no mail where none can be sent to a customer with an address", async () => {
    serve({ ...waiting, mails_customer: false });
    const user = renderOrder();
    expect(await screen.findByRole("note")).toHaveTextContent(
      "No e-mail about this order can reach this customer. Let them know by phone or text message: +48 600 100 200.",
    );
    expect(screen.queryByText(/e-mails the customer/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Refuse" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/on their page/)).not.toHaveTextContent(
      "e-mail",
    );
  });

  it("shows no no-e-mail hint when the customer has an address", async () => {
    serve({ ...waiting, partner_email: "cafe@example.com" });
    renderOrder();
    await screen.findByRole("button", { name: "Confirm and reserve" });
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("shows no no-e-mail hint on an order that did not come through a link", async () => {
    serve({ ...waiting, origin: "typed", partner_email: null });
    renderOrder();
    await screen.findByRole("button", { name: "Confirm and reserve" });
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });
});

const startWith = (toConfirm: number) => ({
  counts: {
    late: 0,
    ready_to_ship: 1,
    waiting_for_goods: 0,
    goods_arrived: 0,
    owed_now: "0.00",
    owed_orders: 0,
    to_confirm: toConfirm,
  },
  todo: [
    ...(toConfirm
      ? [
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
        ]
      : []),
    {
      order_id: "other",
      number: "ZK/2026/041",
      partner_name: "Anna",
      kind: "ready",
    },
  ],
  owed: [],
});

describe("the start screen with a customer's order waiting", () => {
  const renderStart = (toConfirm: number) => {
    server.use(
      http.get("/api/v1/sales/start", () =>
        HttpResponse.json(startWith(toConfirm)),
      ),
    );
    return renderPage(<StartPage />, "/sales", "/sales");
  };

  it("counts it, offers the filter and lists it first with what is short", async () => {
    const user = renderStart(1);
    expect(await screen.findByText("from customers")).toBeInTheDocument();
    // Both to-do rows, in the order the screen lists them.
    const [first] = screen
      .getAllByRole("link")
      .filter((link) =>
        [ORDER_ID, "other"].some(
          (id) => link.getAttribute("href") === `/sales/orders/${id}`,
        ),
      );
    expect(first).toHaveTextContent(
      "Confirm the order from Cafe Rose — 3 lines",
    );
    expect(first).toHaveTextContent(/wants it on .*7/);
    expect(first).toHaveTextContent("Less Strawberry jam free than asked");
    // Listed once: not again in the card of other waiting orders.
    expect(screen.getAllByText(/ZK\/2026\/045/)).toHaveLength(1);
    await user.selectOptions(screen.getByLabelText("Show"), "To confirm");
    expect(screen.queryByText(/Anna/)).not.toBeInTheDocument();
  });

  it("has no tile and no filter while none waits", async () => {
    renderStart(0);
    expect(await screen.findByText(/Anna/)).toBeInTheDocument();
    expect(screen.queryByText("To confirm")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "To confirm" }),
    ).not.toBeInTheDocument();
  });
});

describe("a customer's waiting order on a phone", () => {
  it("says on the closed line that its quantity was not saved", async () => {
    mockPhoneViewport();
    serve();
    server.use(
      http.patch("/api/v1/sales/orders/:id/lines/:lineId", () =>
        HttpResponse.json({ detail: "boom" }, { status: 500 }),
      ),
    );
    const user = renderOrder();
    const lines = within(await screen.findByTestId("incoming-lines"));
    const line = lines.getAllByTestId("incoming-line")[1]!;
    const toggle = within(line).getByRole("button");
    await user.click(toggle);
    const quantity = within(line).getByRole("textbox");
    await user.clear(quantity);
    await user.type(quantity, "4");
    await user.click(toggle);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You confirm: 4 pcs.Not saved. The order still has 6 pcs.",
    );
    expect(lines.queryByRole("textbox")).toBeNull();
    await user.click(toggle);
    expect(within(line).getByRole("textbox")).toHaveValue("4");
  });

  it("draws the order as rows, with the choices of a short line in sight", async () => {
    mockPhoneViewport();
    const sent = serve({
      ...waiting,
      asked: {
        ...waiting.asked,
        lines: [
          ...waiting.asked.lines,
          {
            line_id: "line-gone",
            product_template_id: "product-gone",
            name: "Plum jam",
            quantity: "3",
            unit: "pcs",
            price_from_quantity: null,
          },
        ],
      },
    });
    const user = renderOrder();

    const fields = within(await screen.findByTestId("incoming-fields"));
    expect(fields.getByText("3 Linden Street")).toBeInTheDocument();
    expect(fields.getByText("Before nine, please.")).toBeInTheDocument();
    expect(fields.getByLabelText("Delivery date")).toBeInTheDocument();

    const lines = within(screen.getByTestId("incoming-lines"));
    expect(lines.getByText("Plum jam")).toBeInTheDocument();
    expect(lines.getByText("removed")).toBeInTheDocument();
    expect(
      await lines.findByRole("button", { name: "Only 12 pcs." }),
    ).toBeInTheDocument();

    // The quantity opens with the line and is saved as it is left.
    const label = `You confirm: ${PRODUCTS[0]!.name}`;
    expect(lines.queryByLabelText(label)).toBeNull();
    const first = within(lines.getAllByTestId("incoming-line")[0]!);
    await user.click(first.getByRole("button"));
    const quantity = first.getByRole("textbox");
    await user.clear(quantity);
    await user.type(quantity, "2");
    await user.tab();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      path: `/lines/line-${PRODUCTS[0]!.key}`,
      body: { quantity: "2" },
    });

    // The history is one row until it is opened.
    expect(screen.getByTestId("order-history")).not.toHaveAttribute("open");
    await user.click(screen.getByTestId("order-history-toggle"));
    expect(screen.getByTestId("order-history")).toHaveAttribute("open");
  });
});
