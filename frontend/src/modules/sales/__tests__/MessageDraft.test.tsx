import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { onePage } from "@/test/mocks/page";

import NewOrderPage from "../pages/NewOrderPage";
import StartPage from "../pages/StartPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const PARTNER = {
  id: "44444444-4444-4444-8444-444444444444",
  name: "Cafe Rose",
  type: "customer",
  is_active: true,
};
const PRODUCT_ID = "11111111-1111-4111-8111-111111111111";

const DRAFT = {
  partner_id: PARTNER.id,
  customer_name: "Cafe Rose",
  customer_reference: "PO-7",
  promised_date: null,
  note: null,
  lines: [
    {
      written: "12x raspberry syrup",
      name: "raspberry syrup",
      quantity: "12.000",
      product_template_id: PRODUCT_ID,
      product_name: "Raspberry syrup",
      price: "11.50",
      price_source: "base",
    },
    {
      written: "and some jam",
      name: "jam",
      quantity: null,
      product_template_id: null,
      product_name: null,
      price: null,
      price_source: null,
    },
  ],
};

/** The organization has a usable connection for exactly *keys*. */
function connectionsFor(...keys: string[]) {
  server.use(
    http.get("/api/v1/ai-connections/purposes", () =>
      HttpResponse.json(
        onePage(
          ["sales.order_parse", "sales.order_photo"].map((key) => ({
            key,
            usable: keys.includes(key),
          })),
        ),
      ),
    ),
  );
}

function renderPage(element: React.ReactElement, route: string) {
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
          <HeaderHost>{element}</HeaderHost>
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

let saved: Array<Record<string, unknown>>;

beforeEach(() => {
  saved = [];
  signInWith(["sales:read", "sales:write"]);
  withModules("sales", "warehouse", "partners");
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
        },
        todo: [],
        owed: [],
      }),
    ),
    http.get("/api/v1/partners", () => HttpResponse.json(onePage([PARTNER]))),
    http.get("/api/v1/partners/:id", () => HttpResponse.json(PARTNER)),
    http.get("/api/v1/sales/partners/:id/terms", () => HttpResponse.json(null)),
    // A drafted line with a product asks what is on its way for it.
    http.get("/api/v1/sales/supply", () =>
      HttpResponse.json({
        available: "0.000",
        sources: [],
        can_plan_run: false,
      }),
    ),
    http.get("/api/v1/sales/products/search", () =>
      HttpResponse.json(
        onePage([
          {
            id: PRODUCT_ID,
            name: "Cherry jam",
            sku: null,
            barcode: null,
            uom_id: null,
            price: "9.000000",
            price_source: "base",
            tax_rate: "23",
          },
        ]),
      ),
    ),
    http.post("/api/v1/sales/orders", async ({ request }) => {
      saved.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json({ id: "33333333-3333-4333-8333-333333333333" });
    }),
  );
});

afterEach(() => {
  signOut();
});

describe("a kind of input with no AI connection", () => {
  it("has no button on the start screen or the new order", async () => {
    connectionsFor();
    renderPage(<StartPage />, "/sales");
    renderPage(<NewOrderPage />, "/sales/orders/new");

    expect(await screen.findByText("No orders yet")).toBeInTheDocument();
    expect(screen.queryByText("From a message")).not.toBeInTheDocument();
  });

  it("is left out of the sheet the other kind opens", async () => {
    connectionsFor("sales.order_photo");
    renderPage(<NewOrderPage />, "/sales/orders/new?from_message=1");

    expect(
      await screen.findByRole("button", {
        name: "Photograph or choose a list",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText("E-mail or text message"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Read the message" }),
    ).not.toBeInTheDocument();
  });

  it("offers the way in from the start screen when one is bound", async () => {
    connectionsFor("sales.order_parse");
    renderPage(<StartPage />, "/sales");

    expect(
      await screen.findByRole("link", { name: "From a message" }),
    ).toHaveAttribute("href", "/sales/orders/new?from_message=1");
  });
});

describe("an order drafted from a message", () => {
  it("fills the new order, marks what did not match and saves only on the person's word", async () => {
    connectionsFor("sales.order_parse");
    let pasted: unknown;
    server.use(
      http.post("/api/v1/sales/orders/draft/text", async ({ request }) => {
        pasted = await request.json();
        return HttpResponse.json(DRAFT);
      }),
    );
    const user = renderPage(<NewOrderPage />, "/sales/orders/new");

    await user.click(
      await screen.findByRole("button", { name: "From a message" }),
    );
    await user.type(
      screen.getByLabelText("E-mail or text message"),
      "12x raspberry syrup and some jam",
    );
    await user.click(screen.getByRole("button", { name: "Read the message" }));

    expect(
      await screen.findByText("In the message: “and some jam”"),
    ).toBeInTheDocument();
    expect(pasted).toEqual({ text: "12x raspberry syrup and some jam" });
    expect(screen.getByText("Not matched to a product")).toBeInTheDocument();
    expect(screen.getByDisplayValue("PO-7")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Customer" }),
      ).toHaveTextContent("Cafe Rose"),
    );
    const save = screen.getByRole("button", { name: "Save and confirm" });
    expect(save).toBeDisabled();
    expect(saved).toEqual([]);

    // The person fixes the line that did not match.
    await user.click(screen.getAllByRole("combobox", { name: "Product" })[1]);
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "cherry",
    );
    await user.click(await screen.findByRole("option", { name: /Cherry jam/ }));
    expect(screen.getByText("No quantity")).toBeInTheDocument();
    expect(save).toBeDisabled();
    await user.type(screen.getAllByLabelText("Quantity")[1], "2");
    await user.click(save);

    await waitFor(() =>
      expect(saved).toEqual([
        expect.objectContaining({
          partner_id: PARTNER.id,
          from_message: true,
          customer_reference: "PO-7",
          lines: [
            {
              product_template_id: PRODUCT_ID,
              quantity: "12",
              discount_percent: "0",
            },
            {
              product_template_id: PRODUCT_ID,
              quantity: "2",
              discount_percent: "0",
            },
          ],
        }),
      ]),
    );
  });

  it("says the order could not be read, and keeps the message", async () => {
    connectionsFor("sales.order_parse");
    server.use(
      http.post(
        "/api/v1/sales/orders/draft/text",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new?from_message=1",
    );
    const message = await screen.findByLabelText("E-mail or text message");
    await user.type(message, "two jams");
    await user.click(screen.getByRole("button", { name: "Read the message" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The order could not be read. Nothing was saved. Try again, or add the lines yourself.",
      ),
    );
    expect(message).toHaveValue("two jams");
  });

  it("sends a photographed list to be read", async () => {
    connectionsFor("sales.order_photo");
    let posted = false;
    server.use(
      http.post("/api/v1/sales/orders/draft/photo", () => {
        posted = true;
        return HttpResponse.json({ ...DRAFT, partner_id: null });
      }),
    );
    const user = renderPage(
      <NewOrderPage />,
      "/sales/orders/new?from_message=1",
    );

    // A GIF goes up as it is: the browser shrinks only the other formats.
    await user.upload(
      await screen.findByLabelText("Photograph or choose a list", {
        selector: "input",
      }),
      new File(["x"], "list.gif", { type: "image/gif" }),
    );

    expect(
      await screen.findByText("In the message: “and some jam”"),
    ).toBeInTheDocument();
    expect(posted).toBe(true);
    expect(
      screen.getByText("The message is from “Cafe Rose” — check the customer."),
    ).toBeInTheDocument();
    expect(saved).toEqual([]);
  });
});
