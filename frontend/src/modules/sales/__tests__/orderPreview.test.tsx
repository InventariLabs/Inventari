import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";

import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import { signInWith, signOut } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { withModules } from "@/test/moduleList";
import { renderRouted, screen, waitFor, within } from "@/test/utils";

import type { LineInput, OrderPreviewIn } from "../api/sales";
import NewOrderPage from "../pages/NewOrderPage";

const PARTNER_ID = "44444444-4444-4444-8444-444444444444";
const POWDER_ID = "11111111-1111-4111-8111-111111111111";
const ALMONDS_ID = "22222222-2222-4222-8222-222222222222";

const saved: { lines: LineInput[] }[] = [];

/** `base` a piece, 7.90 from ten on the customer's list; almonds have no price. */
function quote(line: LineInput, base: string | null) {
  const quantity = Number(line.quantity);
  const step = quantity >= 10;
  const typed = line.unit_price ? Number(line.unit_price) : null;
  const own = base === null ? null : Number(base);
  const book =
    line.product_template_id === ALMONDS_ID ? null : step ? 7.9 : own;
  const unit = typed ?? book;
  const source = typed !== null ? "typed" : step ? "list_row" : "base";
  return {
    list_price: unit === null ? null : unit.toFixed(2),
    price_source: unit === null ? null : source,
    price_source_name: source === "list_row" ? "Cafés" : null,
    price_from_quantity: source === "list_row" ? "10" : null,
    line_net: unit === null ? null : (unit * quantity).toFixed(2),
    line_tax: unit === null ? null : "0.00",
    line_gross: unit === null ? null : (unit * quantity).toFixed(2),
  };
}

function serve(
  copied: { product_template_id: string; quantity: string }[],
  pickerPrice: string | null = "11.50",
) {
  server.use(
    http.get("/api/v1/sales/products/search", () =>
      HttpResponse.json(
        onePage([
          {
            id: POWDER_ID,
            name: "Baking Powder",
            sku: null,
            barcode: null,
            uom_id: null,
            price: pickerPrice,
            price_source: pickerPrice ? "base" : null,
          },
        ]),
      ),
    ),
    http.get("/api/v1/partners/:id", () =>
      HttpResponse.json({ id: PARTNER_ID, name: "Anna", type: "CUSTOMER" }),
    ),
    http.get("/api/v1/sales/partners/:id/terms", () =>
      HttpResponse.json({ payment_terms_days: null, delivery_address: null }),
    ),
    http.get("/api/v1/sales/partners/:id/as-last-time", () =>
      HttpResponse.json({
        lines: copied.map((line) => ({
          ...line,
          name:
            line.product_template_id === POWDER_ID
              ? "Baking Powder"
              : "Almonds",
          discount_percent: "0",
        })),
      }),
    ),
    http.get("/api/v1/sales/supply", () =>
      HttpResponse.json({
        available: "1000.000",
        unit: null,
        sources: [],
        can_plan_run: false,
      }),
    ),
    http.post("*/api/v1/sales/orders/preview", async ({ request }) => {
      const { lines } = (await request.json()) as OrderPreviewIn;
      const priced = lines.map((line) => quote(line, pickerPrice));
      const total = priced
        .reduce((sum, line) => sum + Number(line.line_gross ?? 0), 0)
        .toFixed(2);
      return HttpResponse.json({
        lines: priced,
        total_net: total,
        total_tax: "0.00",
        total_gross: total,
      });
    }),
    http.post("/api/v1/sales/orders", async ({ request }) => {
      saved.push((await request.json()) as { lines: LineInput[] });
      return HttpResponse.json({ id: "o-1" }, { status: 201 });
    }),
  );
}

function open(asLastTime = false) {
  renderRouted(
    <PageHeaderContext.Provider value={{ data: {}, setHeader: vi.fn() }}>
      <NewOrderPage />
    </PageHeaderContext.Provider>,
    {
      address: `/sales/orders/new?partner_id=${PARTNER_ID}${asLastTime ? "&as_last_time=1" : ""}`,
    },
  );
  return userEvent.setup();
}

/** The figure beside a total's name. */
const total = (name: string) =>
  screen.getByText(name).nextElementSibling as HTMLElement;

const lineOf = (index: number) =>
  within(screen.getAllByRole("listitem")[index]);

type User = ReturnType<typeof userEvent.setup>;

/** Chooses the powder on the only line and gives it a quantity. */
async function pick(user: User, quantity: string) {
  await user.click(screen.getByRole("combobox", { name: "Product" }));
  await user.type(
    screen.getByRole("combobox", { name: "Name, code or barcode" }),
    "powder",
  );
  await user.click(
    await screen.findByRole("option", { name: /Baking Powder/ }),
  );
  const field = screen.getByLabelText("Quantity");
  await waitFor(() => expect(field).toHaveFocus());
  await retype(user, field, quantity);
}

async function retype(user: User, field: HTMLElement, text: string) {
  await user.clear(field);
  await user.type(field, text);
}

async function save(user: User) {
  const button = screen.getByRole("button", { name: "Save and confirm" });
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
  await waitFor(() => expect(saved).toHaveLength(1));
  return saved[0].lines;
}

beforeEach(() => {
  saved.length = 0;
  signInWith(["sales:read", "sales:write"]);
  withModules("sales", "partners");
});

afterEach(() => signOut());

describe("an order before it is saved", () => {
  it("prices a picked line for its quantity, says why, and adds it up", async () => {
    serve([]);
    const user = open();
    await pick(user, "12");

    expect(await lineOf(0).findByText(/7\.90/)).toBeInTheDocument();
    expect(lineOf(0).getByText(/Cafés.*price from 10/)).toBeInTheDocument();
    await waitFor(() => expect(total("With tax")).toHaveTextContent("94.80"));

    await retype(user, screen.getByLabelText("Quantity"), "2");

    expect(await lineOf(0).findByText(/11\.50/)).toBeInTheDocument();
    expect(lineOf(0).queryByText(/price from/)).not.toBeInTheDocument();
    await waitFor(() => expect(total("With tax")).toHaveTextContent("23.00"));

    // The price shown is the server's to set again, not one the form types.
    expect((await save(user))[0].unit_price).toBeUndefined();
  });

  it("keeps a copied line open for a price and quotes what empty takes", async () => {
    serve([
      { product_template_id: POWDER_ID, quantity: "12" },
      { product_template_id: ALMONDS_ID, quantity: "2" },
    ]);
    const user = open(true);

    expect(
      await screen.findByText(/Leave empty to take .*7\.90/),
    ).toBeInTheDocument();
    expect(lineOf(0).getByText(/Cafés.*price from 10/)).toBeInTheDocument();
    // Almonds have no price, so a total would leave them out.
    expect(
      lineOf(1).getByText("This customer has no price for it — type one"),
    ).toBeInTheDocument();
    expect(total("With tax")).toHaveTextContent("—");

    await user.type(lineOf(1).getByLabelText("Price before tax"), "25");
    await waitFor(() => expect(total("With tax")).toHaveTextContent("144.80"));

    await user.type(lineOf(0).getByLabelText("Price before tax"), "5");
    await waitFor(() => expect(total("With tax")).toHaveTextContent("110.00"));
    expect((await save(user)).map((line) => line.unit_price)).toEqual([
      "5",
      "25",
    ]);
  });

  it("keeps a typed price when a larger quantity has one in the list", async () => {
    serve([], null);
    const user = open();
    await pick(user, "1");
    const price = await screen.findByLabelText("Price before tax");
    await user.type(price, "12");

    await retype(user, screen.getByLabelText("Quantity"), "12");
    await waitFor(() => expect(total("With tax")).toHaveTextContent("144.00"));

    expect(screen.getByLabelText("Price before tax")).toHaveValue("12");
    expect((await save(user))[0].unit_price).toBe("12");
  });

  it("says so when the prices cannot be worked out", async () => {
    serve([{ product_template_id: POWDER_ID, quantity: "12" }]);
    server.use(
      http.post("*/api/v1/sales/orders/preview", () =>
        HttpResponse.json({ detail: "no" }, { status: 400 }),
      ),
    );
    open(true);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The prices could not be worked out.",
    );
    expect(total("With tax")).toHaveTextContent("—");
  });
});
