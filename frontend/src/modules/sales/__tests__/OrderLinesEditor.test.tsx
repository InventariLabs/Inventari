import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";

import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { render, screen, waitFor } from "@/test/utils";

import { OrderLinesEditor } from "../components/OrderLinesEditor";
import { emptyLine, payloadOf, type LineDraft } from "../lib/lines";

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

function Harness() {
  const [lines, setLines] = useState<LineDraft[]>(() => [emptyLine()]);
  return (
    <OrderLinesEditor
      lines={lines}
      partnerId={PARTNER_ID}
      onChange={setLines}
    />
  );
}

describe("the order lines editor", () => {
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
      screen.getByRole("textbox", { name: "Name, SKU or barcode" }),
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
    await user.clear(quantity);
    await user.type(quantity, "12");
    await user.keyboard("{Enter}");

    expect(await screen.findAllByLabelText("Quantity")).toHaveLength(2);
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
      screen.getByRole("textbox", { name: "Name, SKU or barcode" }),
      "raspberry",
    );
    await user.click(
      await screen.findByRole("button", { name: /Raspberry syrup/ }),
    );

    const price = await screen.findByLabelText("Net price");
    await user.type(price, "12.50");
    expect(price).toHaveValue("12.50");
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
});
