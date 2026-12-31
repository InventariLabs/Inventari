import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";

import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { render, screen, waitFor, within, act, renderHook } from "@/test/utils";
import { useFormGuardStore } from "@/store/formGuardStore";

import { PriceLists } from "../components/PriceLists";
import { mockResizableViewport } from "@/test/viewport";
import { useRecordOnPhone } from "@/hooks/useRecordOnPhone";

const LIST = {
  id: "99999999-9999-4999-8999-999999999999",
  name: "Hurt -20%",
  rule_percent: "-20",
  currency: null,
  customer_ids: [],
  customer_names: [],
  rows: [],
  version: 1,
};

const PRODUCT = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Raspberry syrup",
  sku: "SYR-1",
  barcode: "5901234123457",
  uom_id: null,
  unit: "g",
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
      await screen.findByText("Type a name, code or barcode"),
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

    await user.type(await screen.findByLabelText("Price before tax"), "12.50");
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
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "raspberry",
    );
    await user.click(
      await screen.findByRole("option", { name: /Raspberry syrup/ }),
    );

    const picker = screen.getByRole("combobox", { name: "Product" });
    expect(picker).toHaveTextContent("Raspberry syrup");
    expect(picker).not.toHaveTextContent("Choose a product");

    await user.click(picker);
    expect(
      await screen.findByRole("option", { name: /Raspberry syrup/ }),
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
                  unit: "g",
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

  it("names the unit and currency of a price, when typed and once saved", async () => {
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json(
          onePage([
            {
              ...LIST,
              currency: "EUR",
              rows: [
                {
                  id: "88888888-8888-4888-8888-888888888888",
                  product_template_id: PRODUCT.id,
                  product_name: "Cane sugar",
                  unit: "g",
                  min_quantity: "1",
                  price: "9.00",
                },
              ],
            },
          ]),
        ),
      ),
      http.get("/api/v1/sales/products/search", () =>
        HttpResponse.json(onePage([PRODUCT])),
      ),
    );
    const user = userEvent.setup();
    render(<PriceLists canManage />);

    const row = (await screen.findByText(/Cane sugar/)).closest("li")!;
    expect(row).toHaveTextContent("from 1 g");
    expect(row).toHaveTextContent("€9.00 / g");

    await user.click(screen.getByRole("combobox", { name: "Product" }));
    await user.type(
      screen.getByRole("combobox", { name: "Name, code or barcode" }),
      "raspberry",
    );
    await user.click(
      await screen.findByRole("option", { name: /Raspberry syrup/ }),
    );

    const quantity = screen.getByLabelText("From quantity");
    expect(quantity.parentElement).toHaveTextContent("g");
    const price = screen.getByLabelText("Price before tax");
    expect(price.parentElement).toHaveTextContent("EUR / g");
  });

  it("names the customers who lose a list before it is removed", async () => {
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json(
          onePage([
            {
              ...LIST,
              customer_ids: ["a", "b"],
              customer_names: ["Cafe Rose", "Deli Nord"],
            },
          ]),
        ),
      ),
    );
    const user = userEvent.setup();
    render(<PriceLists canManage />);

    await user.click(
      await screen.findByRole("button", {
        name: "Remove the list Hurt -20%",
      }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("These customers lose this list");
    expect(dialog).toHaveTextContent("Cafe Rose");
    expect(dialog).toHaveTextContent("Deli Nord");
  });

  it("changes a list's name and percent in place", async () => {
    let sent: unknown;
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json(onePage([LIST])),
      ),
      http.patch("/api/v1/sales/price-lists/:id", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(LIST);
      }),
    );
    const user = userEvent.setup();
    render(<PriceLists canManage />);

    await user.click(
      await screen.findByRole("button", { name: "Edit the list Hurt -20%" }),
    );
    const sheet = within(screen.getByRole("dialog"));
    const percent = sheet.getByLabelText("Percent over base (−10 for 10% off)");
    expect(percent).toHaveValue("-20");
    await user.clear(percent);
    await user.type(percent, "-10");
    await user.click(sheet.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(sent).toEqual({
        name: "Hurt -20%",
        rule_percent: "-10",
        version: 1,
      }),
    );
  });

  it("refuses a percent that would price goods below zero", async () => {
    const user = userEvent.setup();
    render(<PriceLists canManage />);

    await user.type(await screen.findByLabelText("Name"), "Below");
    const percent = screen.getByLabelText(
      "Percent over base (−10 for 10% off)",
    );
    await user.type(percent, "-150");

    expect(screen.getByRole("alert")).toHaveTextContent("Not below −100");
    expect(screen.getByRole("button", { name: "Add a list" })).toBeDisabled();
  });
});

describe("a price list being typed when the phone is turned", () => {
  it.each([
    { form: "new list", field: "Name" },
    { form: "new price", field: "Price before tax" },
  ])("keeps the screen's shape under the $form form", async ({ field }) => {
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json(onePage([LIST])),
      ),
    );
    const resize = mockResizableViewport();
    render(<PriceLists canManage />);
    const layout = renderHook(() => useRecordOnPhone());
    await userEvent.type(await screen.findByLabelText(field), "12");
    act(() => (document.activeElement as HTMLElement).blur());

    resize(true);

    expect(layout.result.current).toBe(false);
  });
});
