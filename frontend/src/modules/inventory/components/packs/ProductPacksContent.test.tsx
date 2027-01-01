import "@/modules/shopping_lists/module";
import "@/modules/nutrition/module";
import "@/modules/announcements/module";
import { act } from "react";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import ProductCard from "@/modules/inventory/components/ProductCard";
import { signInWith, signOut } from "@/test/auth";
import { buildItem, buildItemTemplate } from "@/test/factories/item";
import { server } from "@/test/mocks/server";
import { serveLocations } from "@/test/serveLocations";
import { render, screen, waitFor, within } from "@/test/utils";
import { mockPhoneViewport, mockWideViewport } from "@/test/viewport";
import type { Item } from "@/types";
import { keepsUntil } from "@/utils/shelfLife";

vi.mock("@/hooks/useIsHomeProfile", () => ({
  useIsHomeProfile: () => true,
}));

const kilogram = {
  id: "2",
  name: "Kilogram",
  symbol: "kg",
  category_name: "Weight",
  rounding: "0.001",
};

const pack = (overrides: Partial<Item>): Item =>
  buildItem({
    name: "Smoked bacon",
    template_id: "tpl-1",
    template: buildItemTemplate({
      name: "Smoked bacon",
      shelf_life_days: 14,
      uom_id: "2",
    }),
    uom_id: "2",
    uom: kilogram,
    location_id: "fridge",
    ...overrides,
  });

const later = pack({
  id: "later",
  quantity: "0.7",
  expiry_date: "2126-12-15",
});
const sooner = pack({
  id: "sooner",
  quantity: "0.5",
  expiry_date: "2126-12-10",
  purchase_price: "20",
});
const gone = pack({
  id: "gone",
  quantity: "0.2",
  expiry_date: "2020-01-01",
  location_id: "cellar",
});

/** Every request that changes something: its method, path and body. */
let writes: { method: string; path: string; body: unknown }[] = [];
let listQueries: URLSearchParams[] = [];

function serve(packs: Item[]) {
  serveLocations([
    { id: "fridge", name: "Fridge" },
    { id: "cellar", name: "Cellar" },
  ]);
  const record = async (request: Request) => {
    writes.push({
      method: request.method,
      path: new URL(request.url).pathname,
      body: await request.json().catch(() => null),
    });
    return HttpResponse.json(packs[0]);
  };
  server.use(
    http.get("/api/v1/items", ({ request }) => {
      listQueries.push(new URL(request.url).searchParams);
      return HttpResponse.json({ items: packs, total: packs.length });
    }),
    http.post("/api/v1/items", ({ request }) => record(request)),
    http.patch("/api/v1/items/:id/discard", ({ request }) => record(request)),
    http.put("/api/v1/items/:id", ({ request }) => record(request)),
  );
}

const card = (item: Item) => (
  <ProductCard item={item} onClose={() => {}} onEdit={() => {}} />
);

const rows = () => screen.findAllByTestId("pack-row");

async function openPack(
  user: ReturnType<typeof userEvent.setup>,
  index: number,
) {
  await user.click(within((await rows())[index]!).getByRole("button"));
}

// The card's module slots load lazily; loaded once here, they cannot land in
// the middle of a test.
beforeAll(async () => {
  signInWith(["items:read", "items:write", "locations:read"]);
  serve([sooner]);
  const { unmount } = render(card(sooner));
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  unmount();
  signOut();
});

beforeEach(() => {
  writes = [];
  listQueries = [];
  signInWith(["items:read", "items:write", "locations:read"]);
  serve([later, gone, sooner]);
});
afterEach(() => signOut());

describe("A home's product card", () => {
  it("lists each pack on hand, earliest first, with the one to eat and the total", async () => {
    render(card(later));

    const [first, second, third] = await rows();
    expect(listQueries[0]!.get("template_ids")).toBe("tpl-1");
    expect(first).toHaveTextContent("0.2 kg");
    expect(second).toHaveTextContent("0.5 kg");
    expect(third).toHaveTextContent("0.7 kg");
    await waitFor(() => expect(first).toHaveTextContent("Cellar"));
    expect(second).toHaveTextContent("Fridge");
    // The pack past its date is never the one to eat.
    expect(first).not.toHaveTextContent("Eat first");
    expect(second).toHaveTextContent("Eat first");
    expect(third).not.toHaveTextContent("Eat first");
    expect(screen.getByTestId("product-total")).toHaveTextContent("1.4 kg");
    expect(screen.getByText("Total, 3 entries")).toBeInTheDocument();
  });

  it("adds a pack from an amount, a proposed date and a price for the whole of it", async () => {
    const user = userEvent.setup();
    render(card(later));
    await rows();

    await user.click(screen.getByRole("button", { name: "Add more" }));
    const sheet = await screen.findByRole("dialog", {
      name: "Add more: Smoked bacon",
    });
    // Nothing else is asked.
    expect(sheet.querySelectorAll("input, select, textarea")).toHaveLength(3);
    // The amount is what is typed first.
    expect(
      within(sheet).getByRole("spinbutton", { name: /^Amount/ }),
    ).toHaveFocus();
    await user.type(
      within(sheet).getByRole("spinbutton", { name: /^Amount/ }),
      "0.4",
    );
    await user.type(within(sheet).getByLabelText(/^Total price/), "10");
    await user.click(within(sheet).getByRole("button", { name: "Add more" }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toMatchObject({
      name: "Smoked bacon",
      template_id: "tpl-1",
      // Beside the pack that is to be eaten first.
      location_id: "fridge",
      quantity: 0.4,
      uom_id: "2",
      expiry_date: keepsUntil(14),
      purchase_price: 25,
    });
  });

  it("proposes the product's date when the opened row names no template", async () => {
    const user = userEvent.setup();
    // What a place's row carries; the products list sends the template.
    render(card({ ...later, template: null }));
    await rows();

    await user.click(screen.getByRole("button", { name: "Add more" }));
    const sheet = await screen.findByRole("dialog", {
      name: "Add more: Smoked bacon",
    });
    await user.type(
      within(sheet).getByRole("spinbutton", { name: /^Amount/ }),
      "0.4",
    );
    await user.click(within(sheet).getByRole("button", { name: "Add more" }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toMatchObject({
      expiry_date: keepsUntil(14),
      unit_confirmed_over_template: false,
    });
  });

  it.each([
    { screenIs: "a desktop", mockViewport: mockWideViewport, tag: "INPUT" },
    { screenIs: "a phone", mockViewport: mockPhoneViewport, tag: "BUTTON" },
  ])(
    "starts on the date when a product counted whole is added on $screenIs",
    async ({ mockViewport, tag }) => {
      mockViewport();
      const piece = {
        id: "3",
        name: "Piece",
        symbol: "pcs",
        category_name: "Count",
        rounding: "1",
      };
      const jar = pack({
        id: "jar",
        quantity: "2",
        uom_id: "3",
        uom: piece,
        template: buildItemTemplate({ name: "Smoked bacon", uom_id: "3" }),
      });
      serve([jar]);
      const user = userEvent.setup();
      render(card(jar));
      await rows();

      await user.click(screen.getByRole("button", { name: "Add more" }));
      const sheet = await screen.findByRole("dialog", {
        name: "Add more: Smoked bacon",
      });
      const date = within(sheet).getByRole("combobox", {
        name: /^Best before/,
      });
      expect(date.tagName).toBe(tag);
      expect(date).toHaveFocus();
    },
  );

  it("takes from the pack that was opened, not from the product's first", async () => {
    const user = userEvent.setup();
    render(card(later));
    await openPack(user, 2);

    const sheet = await screen.findByRole("dialog", {
      name: "0.7 kg",
    });
    await user.click(within(sheet).getByRole("button", { name: "Throw away" }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({
      path: "/api/v1/items/later/discard",
      body: { quantity: 0.7, reason: "DISPOSED" },
    });
  });

  it("keeps what was paid per unit when only the amount of a pack is put right", async () => {
    const user = userEvent.setup();
    render(card(later));
    await openPack(user, 1);
    await user.click(
      await screen.findByRole("button", {
        name: "Correct amount, date or price",
      }),
    );

    const sheet = await screen.findByRole("dialog", {
      name: "Correct amount, date or price",
    });
    // Half a kilogram at 20 a kilogram.
    expect(within(sheet).getByLabelText(/^Total price/)).toHaveValue(10);
    const amount = within(sheet).getByRole("spinbutton", { name: /^Amount/ });
    await user.clear(amount);
    await user.type(amount, "0.4");
    await user.click(within(sheet).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({
      method: "PUT",
      path: "/api/v1/items/sooner",
      body: { quantity: 0.4, expiry_date: "2126-12-10" },
    });
    expect(writes[0]!.body).not.toHaveProperty("purchase_price");
  });

  it("offers a reader without the right to write no pack actions", async () => {
    signOut();
    signInWith(["items:read", "locations:read"]);
    render(card(later));

    const [first] = await rows();
    expect(within(first!).queryByRole("button")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add more" }),
    ).not.toBeInTheDocument();
  });
});
