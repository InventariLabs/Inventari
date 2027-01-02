import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";

import { signInWith, signOut } from "@/test/auth";
import { withLanguage } from "@/test/mocks/i18n";
import { withModules } from "@/test/moduleList";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { render, screen, waitFor, within } from "@/test/utils";
import { turns } from "@/test/time";
import { mockWideViewport } from "@/test/viewport";

import { OrderLinesEditor } from "../components/OrderLinesEditor";
import { draftsFrom, emptyLine, payloadOf, type LineDraft } from "../lib/lines";

const PARTNER_ID = "44444444-4444-4444-8444-444444444444";
const PRODUCT_ID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  signInWith(["sales:read", "sales:write"]);
});

afterEach(() => {
  signOut();
});

const HIT = {
  id: PRODUCT_ID,
  name: "Raspberry syrup",
  sku: "SYR-1",
  barcode: "5901234123457",
  uom_id: null,
  price: "11.500000",
  price_source: "base",
  tax_rate: "23",
};

function Harness({ currency }: { currency?: string }) {
  const [lines, setLines] = useState<LineDraft[]>(() => [emptyLine()]);
  return (
    <OrderLinesEditor
      lines={lines}
      partnerId={PARTNER_ID}
      currency={currency}
      onChange={setLines}
    />
  );
}

describe("the order lines editor", () => {
  it("asks for a product before claiming none matches", async () => {
    withModules("sales");
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("combobox", { name: "Product" }));
    expect(
      await screen.findByText("Type a name, code or barcode"),
    ).toBeInTheDocument();
    expect(screen.queryByText("No such product")).not.toBeInTheDocument();

    server.use(
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(onePage([])),
      ),
    );
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "nothing",
    );
    expect(await screen.findByText("No such product")).toBeInTheDocument();
  });

  it("says so on every form when the lines cannot be priced", async () => {
    withModules("sales");
    server.use(
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(onePage([HIT])),
      ),
      http.post("*/api/v1/sales/orders/preview", () =>
        HttpResponse.json({ detail: "no" }, { status: 400 }),
      ),
    );
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "syrup",
    );
    await user.click(
      await screen.findByRole("option", { name: /Raspberry syrup/ }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The prices could not be worked out.",
    );
  });

  it("puts the picked product's unit beside its quantity", async () => {
    withModules("sales");
    server.use(
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(onePage([{ ...HIT, unit: "kg" }])),
      ),
    );
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "syrup",
    );
    await screen.findByText("Raspberry syrup");
    await user.keyboard("{Enter}");

    expect(await screen.findByText("kg")).toBeInTheDocument();
  });

  it("takes a scanned code with Enter, then the quantity, then a new line", async () => {
    let answer!: () => void;
    const landed = new Promise<void>((resolve) => {
      answer = resolve;
    });
    server.use(
      http.get("/api/v1/sales/products/search", async () => {
        await landed;
        return HttpResponse.json(onePage([HIT]));
      }),
    );
    withModules("sales");
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "5901234123457",
    );
    await user.keyboard("{Enter}");
    // The row on screen is not the answer to the scanned code, so it is not picked.
    expect(screen.queryByText("Raspberry syrup")).not.toBeInTheDocument();

    answer();
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Product" }),
      ).toHaveTextContent("Raspberry syrup"),
    );
    const quantity = screen.getByLabelText("Quantity");
    // The scanner's digits are the quantity; the product trigger keeps no focus.
    await waitFor(() => expect(quantity).toHaveFocus());
    // The pick's prefill is selected, so the scan replaces it instead of
    // landing after it as "112". A scanner sends keys, not a click.
    await user.keyboard("12");
    expect(quantity).toHaveValue("12");
    await user.keyboard("{Enter}");

    expect(await screen.findAllByLabelText("Quantity")).toHaveLength(2);
  });

  it("does not ask for a price on a line copied from the last order", async () => {
    withModules("sales");
    render(
      <OrderLinesEditor
        lines={draftsFrom([
          {
            product_template_id: PRODUCT_ID,
            name: "Powidła",
            quantity: "12",
            discount_percent: "0",
          },
        ])}
        partnerId={PARTNER_ID}
        onChange={() => undefined}
      />,
    );
    // The server takes today's price when the order is saved, so the field
    // must not claim the customer has none.
    expect(
      screen.getByText("Leave empty to take today's price"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("This customer has no price for it — type one"),
    ).not.toBeInTheDocument();
  });

  it("asks for a typed price when the customer has none for the product", async () => {
    server.use(
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(
          onePage([{ ...HIT, price: null, price_source: null }]),
        ),
      ),
    );
    withModules("sales");
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "raspberry",
    );
    await user.click(
      await screen.findByRole("option", { name: /Raspberry syrup/ }),
    );

    const price = await screen.findByLabelText("Price before tax");
    // The product pick moves the focus to the quantity; let that finish
    // before this test types somewhere else.
    await waitFor(() =>
      expect(screen.getByLabelText("Quantity")).toHaveFocus(),
    );
    await user.type(price, "12.50");
    expect(price).toHaveValue("12.50");
  });

  it("keeps the price column on a line whose price is already known", () => {
    withModules("sales");
    const known: LineDraft = {
      ...emptyLine(),
      product: {
        id: PRODUCT_ID,
        name: "Raspberry syrup",
        price: "11.500000",
        price_source: "base",
        priceCurrency: "",
      },
      quantity: "2",
    };
    render(
      <OrderLinesEditor
        lines={[known]}
        partnerId={PARTNER_ID}
        onChange={() => undefined}
      />,
    );
    const row = screen.getByRole("combobox", { name: "Product" }).closest("li");
    expect(row).not.toBeNull();
    const productRow = row as HTMLElement;
    expect(productRow).toHaveClass("field-row");
    expect(productRow).not.toHaveClass("items-end");
    expect(
      within(productRow).getByText("Price before tax"),
    ).toBeInTheDocument();
    expect(within(productRow).getByText(/11[.,]50/)).toBeInTheDocument();
    expect(
      within(productRow).queryByLabelText("Price before tax"),
    ).not.toBeInTheDocument();
    const fields = within(productRow)
      .getByLabelText("Quantity")
      .closest(".grid");
    expect(fields).toHaveClass("grid-cols-1");
    expect(
      within(productRow).getByLabelText("Discount %").closest(".grid"),
    ).toBe(fields);
  });

  it.each([
    { name: "an order", standing: false },
    { name: "a standing order", standing: true },
  ])(
    "starts every field of $name where the product starts on a phone",
    ({ standing }) => {
      withModules("sales");
      // A price to type stands before the quantity, so a second column would
      // push the quantity away from the product's left edge.
      render(
        <OrderLinesEditor
          lines={[emptyLine("service")]}
          partnerId={PARTNER_ID}
          standing={standing}
          onChange={() => undefined}
        />,
      );

      const quantity = screen.getByLabelText("Quantity");
      const fields = quantity.closest(".grid") as HTMLElement;
      expect(fields).toHaveClass("grid-cols-1", "col-start-2", "col-span-2");
      // No cell takes a column of its own below the wide layout.
      for (const cell of fields.children) {
        expect(cell.className).not.toMatch(/(^| )col-(start|span)-/);
      }
    },
  );

  it("asks for a typed price when the order is in another currency", async () => {
    let asked: string | null = null;
    server.use(
      http.get("/api/v1/sales/products/search", ({ request }) => {
        asked = new URL(request.url).searchParams.get("currency");
        return HttpResponse.json(
          onePage([{ ...HIT, price: asked === "EUR" ? null : HIT.price }]),
        );
      }),
    );
    withModules("sales");
    const user = userEvent.setup();
    render(<Harness currency="EUR" />);

    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "raspberry",
    );
    await user.click(
      await screen.findByRole("option", { name: /Raspberry syrup/ }),
    );

    // The base price is in the organization's currency and does not price a
    // euro order: the picker asked for euros and the line takes a typed price.
    expect(asked).toBe("EUR");
    expect(
      await screen.findByLabelText("Price before tax"),
    ).toBeInTheDocument();
  });

  it("gives the net price the whole width on a narrow line so the currency does not cover it", () => {
    withModules("sales");
    render(
      <OrderLinesEditor
        lines={[emptyLine("service")]}
        partnerId={PARTNER_ID}
        currency="EUR"
        onChange={() => undefined}
      />,
    );

    const price = screen.getByLabelText("Price before tax");
    expect(price.parentElement).toHaveTextContent("EUR");
    expect(price.closest(".grid")).toHaveClass("grid-cols-1");
  });

  it("names the product's price in the reader's money format", async () => {
    server.use(
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(onePage([{ ...HIT, price: "8.500000" }])),
      ),
    );
    withModules("sales");
    await withLanguage("pl", async () => {
      const user = userEvent.setup();
      render(<Harness currency="USD" />);

      await user.click(screen.getByRole("combobox", { name: "Produkt" }));
      await user.type(
        screen.getByRole("combobox", { name: "Nazwa, kod lub kod kreskowy" }),
        "raspberry",
      );
      expect(await screen.findByText(/SYR-1 · 8,50\s*USD/)).toBeInTheDocument();
    });
  });
});

describe("the order lines editor on a wide screen", () => {
  const realFrame = globalThis.requestAnimationFrame;
  let realMatchMedia: typeof window.matchMedia;
  // The line's move to the quantity and the closed panel's hand-back to the
  // trigger are both deferred, and a browser can run the move first: at
  // 1920 px the quantity took the focus and the product field took it back a
  // millisecond later. jsdom's 16 ms frames always run after the panel's own
  // task, which would hide that race, so the first frame runs as a task here
  // and the one it asks for inside it — the order the browser showed.
  let insideFrame = false;

  beforeEach(() => {
    realMatchMedia = vi.mocked(window.matchMedia).getMockImplementation()!;
    mockWideViewport();
    insideFrame = false;
    globalThis.requestAnimationFrame = (callback) => {
      if (insideFrame) {
        callback(performance.now());
        return 0;
      }
      insideFrame = true;
      setTimeout(() => {
        callback(performance.now());
        insideFrame = false;
      }, 0);
      return 0;
    };
  });

  afterEach(() => {
    vi.mocked(window.matchMedia).mockImplementation(realMatchMedia);
    globalThis.requestAnimationFrame = realFrame;
  });

  it("takes a scanned code, the quantity and then the next line from the keyboard", async () => {
    let answer!: () => void;
    const landed = new Promise<void>((resolve) => {
      answer = resolve;
    });
    server.use(
      http.get("/api/v1/sales/products/search", async () => {
        await landed;
        return HttpResponse.json(onePage([HIT]));
      }),
    );
    withModules("sales");
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "5901234123457",
    );
    await user.keyboard("{Enter}");
    answer();
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Product" }),
      ).toHaveTextContent("Raspberry syrup"),
    );

    const quantity = screen.getByLabelText("Quantity");
    // The pick hands the focus to the quantity once. The panel's hand-back
    // must not take it back.
    await waitFor(() => expect(quantity).toHaveFocus());
    // Every deferred step has run by now, the hand-back included.
    await turns();
    expect(quantity).toHaveFocus();

    await user.keyboard("30");
    expect(quantity).toHaveValue("30");
    await user.keyboard("{Enter}");
    expect(await screen.findAllByLabelText("Quantity")).toHaveLength(2);
  });
});

describe("the line as it is sent", () => {
  const priced: LineDraft = {
    ...emptyLine(),
    product: {
      id: PRODUCT_ID,
      name: "Raspberry syrup",
      price: null,
      price_source: null,
    },
    quantity: "2",
    unitPrice: "12.50",
  };

  it("carries the typed price of a product this customer has no price for", () => {
    expect(payloadOf(priced)).toEqual({
      product_template_id: PRODUCT_ID,
      quantity: "2",
      discount_percent: "0",
      unit_price: "12.50",
    });
  });

  it("leaves the price out when none is typed, so the customer's price stands", () => {
    expect(payloadOf({ ...priced, unitPrice: "" })).not.toHaveProperty(
      "unit_price",
    );
  });

  it("does not send a typed price once the picked product has its own", () => {
    const own = {
      ...priced,
      product: priced.product && { ...priced.product, price: "11.500000" },
    };
    expect(payloadOf(own)).not.toHaveProperty("unit_price");
  });

  it("sends the typed price when the picker's price is in another currency", () => {
    const elsewhere = {
      ...priced,
      product: priced.product && {
        ...priced.product,
        price: "11.500000",
        priceCurrency: "PLN",
      },
    };
    expect(payloadOf(elsewhere, "EUR")).toMatchObject({
      unit_price: "12.50",
    });
  });

  it("keeps a price the picker found in the order's own currency", () => {
    const own = {
      ...priced,
      unitPrice: "",
      product: priced.product && {
        ...priced.product,
        price: "11.500000",
        priceCurrency: "EUR",
      },
    };
    expect(payloadOf(own, "EUR")).not.toHaveProperty("unit_price");
  });
});
