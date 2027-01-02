import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";

import { signInWith, signOut } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { withModules } from "@/test/moduleList";
import { render, screen, waitFor } from "@/test/utils";

import { OrderLinesEditor } from "../components/OrderLinesEditor";
import { draftsFrom, emptyLine, payloadOf, type LineDraft } from "../lib/lines";

const PRODUCT_ID = "11111111-1111-4111-8111-111111111111";
const KEEP = /^Keep .*12[.,]50.* as the price of Sourdough$/;

/** A line whose product had no price when it was picked for this currency. */
function unpriced(priceCurrency = ""): LineDraft {
  return {
    ...emptyLine(),
    product: {
      id: PRODUCT_ID,
      name: "Sourdough",
      price: null,
      price_source: null,
      priceCurrency,
    },
  };
}

/** The product as looked up in the organization's own currency. */
function servePrice(price: string | null) {
  const lookups: URLSearchParams[] = [];
  server.use(
    http.get("/api/v1/sales/products/search", ({ request }) => {
      lookups.push(new URL(request.url).searchParams);
      return HttpResponse.json(
        onePage([
          {
            id: PRODUCT_ID,
            name: "Sourdough",
            sku: null,
            barcode: null,
            uom_id: null,
            price,
            price_source: price ? "base" : null,
            tax_rate: "0",
          },
        ]),
      );
    }),
  );
  return lookups;
}

function serveSave(status = 204) {
  const saved: unknown[] = [];
  server.use(
    http.put(`/api/v1/sales/prices/base/${PRODUCT_ID}`, async ({ request }) => {
      saved.push(await request.json());
      return status === 204
        ? new HttpResponse(null, { status })
        : HttpResponse.json(
            { detail: { code: "SALES_PRICE_EXISTS", message: "Priced" } },
            { status },
          );
    }),
  );
  return saved;
}

let latest: LineDraft[] = [];

function Harness({
  start,
  currency,
  standing,
}: {
  start: LineDraft[];
  currency?: string;
  standing?: boolean;
}) {
  const [lines, setLines] = useState(start);
  latest = lines;
  return (
    <OrderLinesEditor
      lines={lines}
      partnerId="44444444-4444-4444-8444-444444444444"
      currency={currency}
      standing={standing}
      onChange={setLines}
    />
  );
}

beforeEach(() => {
  signInWith(["sales:read", "sales:write", "sales:manage"]);
  withModules("sales");
});

afterEach(() => signOut());

async function typePrice(text: string) {
  const user = userEvent.setup();
  await user.type(screen.getAllByLabelText("Price before tax")[0], text);
  return user;
}

describe("keeping a typed price as the product's own", () => {
  it("saves it once asked, and leaves the typed price on the order", async () => {
    servePrice(null);
    const saved = serveSave();
    render(<Harness start={[unpriced(), unpriced()]} />);
    expect(screen.queryByRole("button", { name: /^Keep/ })).toBeNull();

    const user = await typePrice("12.50");
    await user.click(await screen.findByRole("button", { name: KEEP }));

    // Both lines of the product say it, and neither asks again.
    expect(await screen.findAllByRole("status")).toHaveLength(2);
    expect(
      screen.getAllByText(/12\.50 is now the price of Sourdough/),
    ).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /^Keep/ })).toBeNull();
    expect(screen.queryByText(/This customer has no price/)).toBeNull();
    // No version: the server refuses the save where a price exists.
    expect(saved).toEqual([{ price: "12.50" }]);
    expect(payloadOf(latest[0])?.unit_price).toBe("12.50");
  });

  it("keeps the typed price once the product is quoted at the kept one", async () => {
    servePrice(null);
    const saved = serveSave();
    const quoted: (string | null)[] = [];
    server.use(
      http.post("*/api/v1/sales/orders/preview", () => {
        const book = saved.length > 0 ? "12.50" : null;
        quoted.push(book);
        const line = {
          list_price: book,
          price_source: book ? "base" : null,
          price_source_name: null,
          price_from_quantity: null,
          line_net: book,
          line_tax: book,
          line_gross: book,
        };
        return HttpResponse.json({
          lines: [line],
          total_net: "0.00",
          total_tax: "0.00",
          total_gross: "0.00",
        });
      }),
    );
    render(<Harness start={[unpriced()]} />);
    const user = await typePrice("12.50");
    await user.click(await screen.findByRole("button", { name: KEEP }));
    await waitFor(() => expect(quoted).toContain("12.50"));

    expect(await screen.findByLabelText("Price before tax")).toHaveValue(
      "12.50",
    );
    expect(payloadOf(latest[0])?.unit_price).toBe("12.50");
  });

  it("lets a long product name wrap instead of cutting it", async () => {
    servePrice(null);
    render(<Harness start={[unpriced()]} />);
    await typePrice("12.50");

    const button = await screen.findByRole("button", { name: KEEP });
    expect(button).toHaveClass("whitespace-normal", "h-auto");
    expect(button.querySelector(".truncate")).toBeNull();
  });

  it.each(["", "0", "-3", "abc"])("offers nothing for %j", async (text) => {
    const lookups = servePrice(null);
    render(<Harness start={[unpriced()]} />);
    if (text) await typePrice(text);
    expect(lookups).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Keep/ })).toBeNull();
  });

  it("offers nothing to an account that may not set prices", async () => {
    signInWith(["sales:read", "sales:write"]);
    const lookups = servePrice(null);
    render(<Harness start={[unpriced()]} />);
    await typePrice("12.50");
    expect(lookups).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Keep/ })).toBeNull();
  });

  it("offers nothing on an order in another currency", async () => {
    const lookups = servePrice(null);
    render(<Harness start={[unpriced("EUR")]} currency="EUR" />);
    await typePrice("12.50");
    expect(lookups).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Keep/ })).toBeNull();
  });

  it.each([
    ["looked up for another currency", () => unpriced("EUR")],
    [
      "copied from the last order",
      () =>
        draftsFrom([
          {
            product_template_id: PRODUCT_ID,
            name: "Sourdough",
            quantity: "1",
            discount_percent: "0",
          },
        ])[0],
    ],
  ])(
    "offers nothing for a priced product on a line %s",
    async (_name, line) => {
      const lookups = servePrice("9.000000");
      render(<Harness start={[line()]} />);
      await typePrice("12.50");
      await waitFor(() => expect(lookups).toHaveLength(1));
      expect(lookups[0].get("currency")).toBeNull();
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: /^Keep/ })).toBeNull(),
      );
    },
  );

  it("stops offering when the product was priced meanwhile", async () => {
    servePrice(null);
    const saved = serveSave(409);
    render(<Harness start={[unpriced()]} />);
    const user = await typePrice("12.50");
    const button = await screen.findByRole("button", { name: KEEP });
    servePrice("9.000000");
    await user.click(button);

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^Keep/ })).toBeNull(),
    );
    expect(saved).toEqual([{ price: "12.50" }]);
    expect(screen.queryByText(/is now the price/)).toBeNull();
  });
});
