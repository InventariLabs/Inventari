import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";

import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { render, screen, waitFor, within } from "@/test/utils";
import { useFormGuardStore } from "@/store/formGuardStore";

import { PriceLists } from "../components/PriceLists";

const LIST = {
  id: "99999999-9999-4999-8999-999999999999",
  name: "Hurt -20%",
  rule_percent: "-20",
  currency: null,
  customer_ids: [],
  rows: [],
  version: 1,
};

const PRODUCT = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Raspberry syrup",
  sku: "SYR-1",
  barcode: "5901234123457",
  uom_id: null,
  price: "11.500000",
  price_source: "base",
  tax_rate: "23",
};

beforeEach(() => {
  signInWith(["sales:read", "sales:write", "sales:manage"]);
  withModules("sales");
  server.use(
    http.get("/api/v1/sales/price-lists", () => HttpResponse.json(onePage([]))),
  );
});

afterEach(() => {
  signOut();
  useFormGuardStore.getState().setDirtyForm(null);
});

describe("the price lists panel", () => {
  it("asks for a product before claiming none matches", async () => {
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json(onePage([LIST])),
      ),
    );
    const user = userEvent.setup();
    render(<PriceLists canManage />);

    await user.click(await screen.findByRole("combobox", { name: "Product" }));
    expect(
      await screen.findByText("Type a name, SKU or barcode"),
    ).toBeInTheDocument();
    expect(screen.queryByText("No such product")).not.toBeInTheDocument();
  });

  it("shows the list the save answered with, even while the read lags", async () => {
    // The read that follows the save still answers with the page from before
    // it; the screen must not depend on that read to show the result.
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json(onePage([])),
      ),
      http.post("/api/v1/sales/price-lists", () => HttpResponse.json(LIST)),
    );
    const user = userEvent.setup();
    render(<PriceLists canManage />);

    await user.type(await screen.findByLabelText("Name"), "Hurt -20%");
    await user.click(screen.getByRole("button", { name: "Add a list" }));

    expect(
      await screen.findByRole("button", {
        name: "Remove the list Hurt -20%",
      }),
    ).toBeInTheDocument();
  });

  it("names the price list, not the order, in the add-a-list leave question", async () => {
    const user = userEvent.setup();
    render(<PriceLists canManage />);

    await user.type(await screen.findByLabelText("Name"), "Hurt");
    await waitFor(() =>
      expect(useFormGuardStore.getState().dirtyForm).toBe(
        "The price list form",
      ),
    );
  });

  it("names the price list, not the order, in the add-a-row leave question", async () => {
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json(onePage([LIST])),
      ),
    );
    const user = userEvent.setup();
    render(<PriceLists canManage />);

    await user.type(await screen.findByLabelText("Net price"), "12.50");
    await waitFor(() =>
      expect(useFormGuardStore.getState().dirtyForm).toBe(
        "The price list form",
      ),
    );
  });

  it("keeps the chosen product name visible before the row is added", async () => {
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json(onePage([LIST])),
      ),
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(onePage([PRODUCT])),
      ),
    );
    const user = userEvent.setup();
    render(<PriceLists canManage />);

    await user.click(await screen.findByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("textbox", { name: "Name, SKU or barcode" }),
      "raspberry",
    );
    await user.click(
      await screen.findByRole("button", { name: /Raspberry syrup/ }),
    );

    const picker = screen.getByRole("combobox", { name: "Product" });
    expect(picker).toHaveTextContent("Raspberry syrup");
    expect(picker).not.toHaveTextContent("Choose a product");

    await user.click(picker);
    expect(
      await screen.findByRole("button", { name: /Raspberry syrup/ }),
    ).toBeInTheDocument();
  });

  it("asks before a price row is removed and deletes it only when told to", async () => {
    let removed = 0;
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json(
          onePage([
            {
              ...LIST,
              rows: [
                {
                  id: "88888888-8888-4888-8888-888888888888",
                  product_template_id: PRODUCT.id,
                  product_name: "Raspberry syrup",
                  min_quantity: "1",
                  price: "9.00",
                },
              ],
            },
          ]),
        ),
      ),
      http.delete("/api/v1/sales/price-lists/:id/rows/:rowId", () => {
        removed += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    render(<PriceLists canManage />);

    await user.click(
      await screen.findByRole("button", {
        name: "Remove the row for Raspberry syrup",
      }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Remove the price for Raspberry syrup?");
    expect(removed).toBe(0);

    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(removed).toBe(1));
  });
});
