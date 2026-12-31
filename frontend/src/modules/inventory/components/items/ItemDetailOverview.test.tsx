import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { addDays, format } from "date-fns";
import { server } from "@/test/mocks/server";
import { beforeEach, describe, it, expect, vi } from "vitest";
import { QueryWrapper } from "@/test/queryWrapper";
import ItemDetailOverview from "./ItemDetailOverview";
import type { CategoryDTO, Item, StorageLocationSummary } from "@/types";
import {
  makeLocationField,
  makeStorageSummary,
} from "@/test/factories/storage";
import { settle } from "@/test/time";
import { mockPhoneViewport } from "@/test/viewport";
import { buildItem } from "@/test/factories/item";

// The link to the product's shelves is offered where a module records
// movements; the tests render outside the shell's provider.
vi.mock("@/contexts/ModulesContext", () => ({
  useEnabledModulesOptional: () => ["warehouse"],
}));

// The switch for aggregated stock value, set per test so the overview's own
// rows are seen not to depend on it.
const showInventoryValue = vi.hoisted(() => ({ current: true }));
vi.mock("@/modules/shared/hooks/useShowInventoryValue", () => ({
  useShowInventoryValue: () => showInventoryValue.current,
}));

const atHome = vi.hoisted(() => ({ current: false }));
vi.mock("@/hooks/useIsHomeProfile", () => ({
  useIsHomeProfile: () => atHome.current,
}));

// Whether the account may change products; a writer unless a test says not.
const mayWrite = vi.hoisted(() => ({ current: true }));
vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => mayWrite.current,
}));

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "USD",
}));

beforeEach(() => {
  showInventoryValue.current = true;
  mayWrite.current = true;
});

const shelf = makeStorageSummary({
  id: "loc-1",
  name: "Cold Storage",
  usage: "internal",
});

const consumed = makeStorageSummary({
  id: "loc-virtual",
  name: "Consumed (Virtual)",
  usage: "customer",
});

const categories: CategoryDTO[] = [];

function item(fields: Record<string, unknown>): Item {
  return buildItem({
    id: "item-1",
    name: "Butter",
    quantity: "0",
    location_id: "loc-virtual",
    ...fields,
  });
}

function renderOverview(props: {
  item: Item;
  storages: StorageLocationSummary[];
}) {
  render(
    <QueryWrapper>
      <MemoryRouter>
        <ItemDetailOverview
          item={props.item}
          storages={props.storages}
          categories={categories}
        />
      </MemoryRouter>
    </QueryWrapper>,
  );
}

const day = (offset: number) =>
  format(addDays(new Date(), offset), "yyyy-MM-dd");

describe("ItemDetailOverview — where the record is", () => {
  it("says a record is used up, not the name of the system's place for it", () => {
    // The record is alive and answers under its address, so the row stays; the
    // place's own name means nothing to the person reading it.
    renderOverview({ item: item({}), storages: [shelf, consumed] });

    expect(screen.getByText("Out of stock")).toBeInTheDocument();
    expect(screen.queryByText("Consumed (Virtual)")).not.toBeInTheDocument();
    // And the way back is named on the record itself, not left to a URL.
    const hint = screen.getByText(/brings it back to a location/i);
    expect(hint).toBeInTheDocument();
    // The Add action appears only once the record stands on a shelf again.
    expect(hint).toHaveTextContent(/after that you can add/i);
    expect(hint).not.toHaveTextContent(/"Add"/);
  });

  it("keeps the shelf a used-up record left, and says the way back", () => {
    const usedUp = item({ metadata: { emptied_from: "loc-1" } });
    renderOverview({ item: usedUp, storages: [shelf, consumed] });

    expect(screen.getByText("Out of stock")).toBeInTheDocument();
    expect(screen.getByText("Previously: Cold Storage")).toBeInTheDocument();
    expect(screen.getByText(/returns it to Cold Storage/i)).toBeInTheDocument();
  });

  it("names a thrown-away record as a loss, not as something consumed", () => {
    const loss = makeStorageSummary({
      id: "loc-loss",
      name: "Inventory Loss (Virtual)",
      usage: "inventory",
    });
    renderOverview({
      item: item({ location_id: "loc-loss" }),
      storages: [shelf, loss],
    });

    expect(screen.getByText("Inventory loss")).toBeInTheDocument();
    expect(screen.queryByText("Out of stock")).not.toBeInTheDocument();
    // The note says what happened, the same way the place does.
    expect(
      screen.getByText(/^Inventory loss: the system/i),
    ).toBeInTheDocument();
  });

  it("writes the weight the way the rest of the app writes amounts", () => {
    // The card printed the serialized column verbatim — "1.6000000000000
    // kg" on every one of the 66 items that had a weight. The conversion
    // now rounds to the gram, and the trailing scale of a numeric column is
    // not precision anybody typed either.
    renderOverview({
      item: item({ weight: "1.600", weight_unit: "kg" }),
      storages: [shelf],
    });

    expect(screen.getByText("1.6 kg")).toBeInTheDocument();
  });

  it("shows a partly used pack as the fraction left, not a whole pack", () => {
    renderOverview({
      item: item({
        location_id: "loc-1",
        quantity: "0.900",
        uom: { symbol: "pack", rounding: "1.000000" },
      }),
      storages: [shelf],
    });

    expect(screen.getByText(/^0\.9\b/)).toBeInTheDocument();
    expect(screen.queryByText(/^1 pack/i)).toBeNull();
  });

  it("says nothing extra for a record on a real shelf", () => {
    renderOverview({
      item: item({ location_id: "loc-1", quantity: 3 }),
      storages: [shelf, consumed],
    });

    expect(screen.getByText("Cold Storage")).toBeInTheDocument();
    expect(screen.queryByText("Customer")).not.toBeInTheDocument();
    expect(screen.queryByText(/brings it back to a location/i)).toBeNull();
  });
});

describe("ItemDetailOverview — the weight of a record", () => {
  it("adds no weight row to a record counted in kilograms", () => {
    // The line's quantity is already its weight: "5 kg" under Quantity and
    // "5 kg" under Net weight were the same answer twice.
    renderOverview({
      item: item({
        location_id: "loc-1",
        quantity: "5",
        uom: { symbol: "kg", category_name: "Weight" } as Item["uom"],
        weight: "5.000",
        weight_unit: "kg",
      }),
      storages: [shelf],
    });

    expect(screen.getByText("Quantity")).toBeInTheDocument();
    expect(screen.queryByText("Net weight")).toBeNull();
  });

  it("adds no weight row to a record counted in litres", () => {
    renderOverview({
      item: item({
        location_id: "loc-1",
        quantity: "1.5",
        uom: { symbol: "l", category_name: "Volume" } as Item["uom"],
        weight: "1.500",
        weight_unit: "l",
      }),
      storages: [shelf],
    });

    expect(screen.queryByText("Net weight")).toBeNull();
  });

  it("still gives the total weight of a line counted in pieces", () => {
    renderOverview({
      item: item({
        location_id: "loc-1",
        quantity: "3",
        uom: { symbol: "pcs", category_name: "Unit" } as Item["uom"],
        weight: "1.500",
        weight_unit: "kg",
      }),
      storages: [shelf],
    });

    expect(screen.getByText("Net weight")).toBeInTheDocument();
    expect(screen.getByText("1.5 kg")).toBeInTheDocument();
  });

  it("calls the total of litres a volume, not a weight", () => {
    renderOverview({
      item: item({
        location_id: "loc-1",
        quantity: "3",
        uom: { symbol: "pcs", category_name: "Unit" } as Item["uom"],
        weight: "0.750",
        weight_unit: "l",
      }),
      storages: [shelf],
    });

    expect(screen.getByText("Net volume")).toBeInTheDocument();
    expect(screen.queryByText("Net weight")).toBeNull();
  });
});

/**
 * The "Show inventory value" switch decides aggregated stock value — the
 * list's totals, the stats overview, the valuation section, stock-as-of —
 * and each of those has its own test with the switch off. The price of one
 * product is a field like the others: the record shows it when it is set,
 * whichever way the switch stands.
 */
describe("ItemDetailOverview — the price of one product", () => {
  it("shows the purchase price where the profile shows stock value", () => {
    renderOverview({
      item: item({ purchase_price: "12.50" }),
      storages: [shelf],
    });

    expect(screen.getByText("$12.50")).toBeInTheDocument();
  });

  it("shows a set purchase price where the profile does not show stock value", () => {
    showInventoryValue.current = false;
    renderOverview({
      item: item({ purchase_price: "12.50" }),
      storages: [shelf],
    });

    expect(screen.getByText(/purchase price/i)).toBeInTheDocument();
    expect(screen.getByText("$12.50")).toBeInTheDocument();
  });

  it("shows a price per gram below a cent to the places it is kept to", () => {
    renderOverview({
      item: item({ purchase_price: "0.1250" }),
      storages: [shelf],
    });

    expect(screen.getByText("$0.125")).toBeInTheDocument();
  });

  it("shows a gram price as the price of a kilogram", async () => {
    renderOverview({
      item: item({ purchase_price: "0.0789", uom_id: "1" }),
      storages: [shelf],
    });

    expect(await screen.findByText("$78.90")).toBeInTheDocument();
    expect(screen.getByText("/ kg")).toBeInTheDocument();
  });

  it("shows a stored price in the record's own currency", () => {
    // The organization's currency changed after this record was received in
    // another one: "12,50 zł" for 12.50 EUR is a different amount of money.
    renderOverview({
      item: item({ purchase_price: "12.50", currency: "EUR" }),
      storages: [shelf],
    });

    expect(screen.getByText("€12.50")).toBeInTheDocument();
    expect(screen.queryByText("$12.50")).not.toBeInTheDocument();
  });

  it("calls a produced record's cost production cost and shows its batches", () => {
    renderOverview({
      item: item({
        purchase_price: "12.50",
        lot_name: "2026-12-17-1",
        production_order_number: "PR/2026/0001",
      }),
      storages: [shelf],
    });

    expect(screen.getByText("Production cost")).toBeInTheDocument();
    expect(screen.queryByText(/purchase price/i)).not.toBeInTheDocument();
    expect(screen.getByText("Batch")).toBeInTheDocument();
    expect(screen.getByText("2026-12-17-1")).toBeInTheDocument();
    expect(screen.getByText("Production number")).toBeInTheDocument();
    expect(screen.getByText("PR/2026/0001")).toBeInTheDocument();
  });

  it("calls a record's price purchase price when it carries a batch but no production run", () => {
    renderOverview({
      item: item({
        purchase_price: "12.50",
        lot_name: "2026-12-17-1",
        production_order_number: null,
      }),
      storages: [shelf],
    });

    expect(screen.getByText("2026-12-17-1")).toBeInTheDocument();
    expect(screen.getByText(/purchase price/i)).toBeInTheDocument();
    expect(screen.queryByText("Production cost")).not.toBeInTheDocument();
  });

  it("has no price row for a product with no price set", () => {
    showInventoryValue.current = false;
    renderOverview({
      item: item({ purchase_price: null }),
      storages: [shelf],
    });

    expect(screen.queryByText(/purchase price/i)).toBeNull();
  });
});

describe("ItemDetailOverview — the order the product's stock leaves in", () => {
  it("names the product's strategy", () => {
    renderOverview({
      item: item({ template: { id: "t1", removal_strategy: "FEFO" } }),
      storages: [shelf],
    });

    expect(screen.getByText("Issue order")).toBeInTheDocument();
    expect(screen.getByText("Earliest expiry first")).toBeInTheDocument();
  });

  it("reads a product with none set as FIFO, as the stock engine does", () => {
    renderOverview({
      item: item({ template: { id: "t1", removal_strategy: null } }),
      storages: [shelf],
    });

    expect(screen.getByText("Oldest received first")).toBeInTheDocument();
  });

  it("has no row for a record without a product", () => {
    renderOverview({ item: item({}), storages: [shelf] });

    expect(screen.queryByText("Issue order")).not.toBeInTheDocument();
  });

  it("says nothing about a rotation rule at home", () => {
    atHome.current = true;
    renderOverview({
      item: item({ template: { id: "t1", removal_strategy: null } }),
      storages: [shelf],
    });

    expect(screen.queryByText("Issue order")).not.toBeInTheDocument();
    atHome.current = false;
  });
});

describe("ItemDetailOverview — the fields its location asks for", () => {
  // A field set on a warehouse applies to every shelf inside it; the form
  // asks for it and saves the answer in the record's metadata. The overview
  // drew only its fixed rows, so the answer was nowhere to be read back.
  const rackShelf = makeStorageSummary({
    id: "loc-shelf",
    name: "Shelf 3",
    field_definitions: [
      makeLocationField("colour", {
        label: "Colour",
        type: "select",
        options: ["Blue", "Red"],
      }),
    ],
    inherited_field_definitions: [
      {
        ...makeLocationField("opened_on", { label: "Opened on", type: "date" }),
        from_id: "loc-rack",
        from_name: "Rack A",
      },
      {
        ...makeLocationField("fragile", { label: "Fragile", type: "boolean" }),
        from_id: "loc-wh",
        from_name: "Warehouse",
      },
      {
        ...makeLocationField("supplier", { label: "Supplier", type: "text" }),
        from_id: "loc-wh",
        from_name: "Warehouse",
      },
    ],
  });

  it("shows each answered field under its own label, from any level", () => {
    renderOverview({
      item: item({
        location_id: "loc-shelf",
        quantity: 1,
        metadata: {
          colour: "Blue",
          opened_on: "2026-10-20",
          fragile: true,
          off_enriched: true,
        },
      }),
      storages: [rackShelf],
    });

    expect(screen.getByText("Colour")).toBeInTheDocument();
    expect(screen.getByText("Blue")).toBeInTheDocument();
    expect(screen.getByText("Opened on")).toBeInTheDocument();
    expect(screen.queryByText("2026-10-20")).not.toBeInTheDocument();
    expect(screen.getByText("Fragile")).toBeInTheDocument();
    expect(screen.getByText("Yes")).toBeInTheDocument();
    // A field nobody answered stays absent, like every other empty row.
    expect(screen.queryByText("Supplier")).not.toBeInTheDocument();
  });

  it("opens a stored file from its name", () => {
    renderOverview({
      item: item({
        location_id: "loc-shelf",
        quantity: 1,
        metadata: { manual: "/uploads/org/manual.pdf" },
      }),
      storages: [
        {
          ...rackShelf,
          field_definitions: [
            makeLocationField("manual", { label: "Manual", type: "file" }),
          ],
        },
      ],
    });

    expect(screen.getByRole("link", { name: "manual.pdf" })).toHaveAttribute(
      "href",
      "/uploads/org/manual.pdf",
    );
  });

  it("reads a saved no as an answer, not as a blank", () => {
    // The form stores false only when someone unticks the box, and an
    // imported "no" lands as false: both are answers the reader must see.
    renderOverview({
      item: item({
        location_id: "loc-shelf",
        quantity: 1,
        metadata: { fragile: false },
      }),
      storages: [rackShelf],
    });

    expect(screen.getByText("Fragile")).toBeInTheDocument();
    expect(screen.getByText("No")).toBeInTheDocument();
  });
});

describe("ItemDetailOverview — a label put on the wrong product", () => {
  it("frees the label from the product page, after asking", async () => {
    const freed: string[] = [];
    server.use(
      http.post("/api/v1/labels/pool/:code/unassign", ({ params }) => {
        freed.push(String(params.code));
        return HttpResponse.json({ message: "Label is now free for reuse" });
      }),
    );
    const user = userEvent.setup();
    renderOverview({
      item: item({ label_code: "STM-0042", location_id: "loc-1" }),
      storages: [shelf],
    });

    await user.click(
      screen.getByRole("button", { name: "Free label STM-0042" }),
    );
    // Nothing happens until the question is answered.
    expect(freed).toEqual([]);
    await user.click(await screen.findByRole("button", { name: "Free label" }));

    await waitFor(() => expect(freed).toEqual(["STM-0042"]));
  });

  it("offers nothing to an account that may not change products", () => {
    mayWrite.current = false;
    renderOverview({
      item: item({ label_code: "STM-0042", location_id: "loc-1" }),
      storages: [shelf],
    });

    expect(screen.getByText("STM-0042")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Free label/ })).toBeNull();
  });

  it("offers nothing on a product with no label", () => {
    renderOverview({ item: item({ location_id: "loc-1" }), storages: [shelf] });

    expect(screen.queryByRole("button", { name: /^Free label/ })).toBeNull();
  });
});

describe("ItemDetailOverview — a product held in several records", () => {
  const rice = (fields: Record<string, unknown> = {}) =>
    item({
      name: "Rice 1 kg",
      quantity: "1",
      location_id: "loc-1",
      template_id: "tpl-rice",
      uom: { symbol: "pcs" },
      ...fields,
    });

  function serveTotal(total: string) {
    server.use(
      http.get("/api/v1/items/product-templates/tpl-rice/stock", () =>
        HttpResponse.json({
          product_template_id: "tpl-rice",
          total_quantity: total,
          uom_symbol: "pcs",
        }),
      ),
    );
  }

  it("shows the product's total on the first screen, where a search result promised it", async () => {
    serveTotal("2");
    renderOverview({ item: rice(), storages: [shelf] });

    expect(await screen.findByText("In all locations")).toBeInTheDocument();
    expect(screen.getByText("2 pcs.")).toBeInTheDocument();
  });

  it("says where the product is and how much in one row, not two", async () => {
    serveTotal("2");
    renderOverview({ item: rice(), storages: [shelf] });

    const total = await screen.findByText("2 pcs.");
    expect(screen.getAllByText("In all locations")).toHaveLength(1);
    expect(screen.queryByText("Where it lies")).toBeNull();
    expect(total.closest("a")).toHaveAttribute(
      "href",
      "/inventory/stock?template=tpl-rice",
    );
  });

  it("adds nothing when the record is all there is of the product", async () => {
    serveTotal("1");
    renderOverview({ item: rice(), storages: [shelf] });

    await screen.findByText("Quantity");
    await settle();
    expect(screen.queryByText("In all locations")).toBeNull();
    // The place is named in its own row; no second row may claim the
    // product lies in every location.
    expect(screen.queryByText("Where it lies")).toBeNull();
    expect(screen.queryByText("In every location")).toBeNull();
  });
});

describe("ItemDetailOverview — marking an expiry date", () => {
  it("marks a past expiry date as expired, as the list does", () => {
    renderOverview({
      item: item({ expiry_date: day(-10), location_id: "loc-1" }),
      storages: [shelf],
    });

    const badge = screen.getByTestId("item-expiry");
    expect(badge).toHaveAttribute("data-expiry-state", "expired");
    expect(badge.closest("div")).toHaveTextContent("Expiry date");
  });

  it("marks a date within a week as expiring soon", () => {
    renderOverview({
      item: item({ expiry_date: day(3), location_id: "loc-1" }),
      storages: [shelf],
    });

    expect(screen.getByTestId("item-expiry")).toHaveAttribute(
      "data-expiry-state",
      "expiring",
    );
  });

  it("leaves a date further out unmarked", () => {
    renderOverview({
      item: item({ expiry_date: day(30), location_id: "loc-1" }),
      storages: [shelf],
    });

    expect(screen.getByTestId("item-expiry")).toHaveAttribute(
      "data-expiry-state",
      "ok",
    );
  });

  it("judges the date that counts when an opened package has an earlier use-by", () => {
    renderOverview({
      item: item({
        expiry_date: day(30),
        effective_expiry_date: day(-2),
        location_id: "loc-1",
      }),
      storages: [shelf],
    });

    expect(screen.getByTestId("item-expiry")).toHaveAttribute(
      "data-expiry-state",
      "expired",
    );
  });

  it("leaves out the row when the record has no expiry date", () => {
    renderOverview({
      item: item({ expiry_date: null, location_id: "loc-1" }),
      storages: [shelf],
    });

    expect(screen.queryByText("Expiry date")).toBeNull();
  });
});

describe("ItemDetailOverview — on a phone", () => {
  it("draws the record as rows, with the shelf and the dates above the fold", async () => {
    mockPhoneViewport();
    const user = userEvent.setup();
    renderOverview({
      item: item({
        quantity: "4",
        location_id: "loc-1",
        expiry_date: day(30),
        brand: "Dairy Farm",
        description: null,
      }),
      storages: [shelf],
    });

    const first = within(screen.getByTestId("item-fields"));
    expect(first.getByText("Cold Storage")).toBeInTheDocument();
    expect(first.getByText("Expiry date")).toBeInTheDocument();
    // The amount is the figure above, not one more row.
    expect(first.queryByText("Quantity")).toBeNull();
    expect(screen.getByText("Quantity")).toBeInTheDocument();

    const rest = within(screen.getByTestId("item-more-fields"));
    expect(rest.getByText("Dairy Farm")).toBeInTheDocument();
    expect(rest.queryByText("Description / notes")).toBeNull();
    await user.click(rest.getByRole("button", { name: /empty fields/ }));
    expect(rest.getByText("Description / notes")).toBeInTheDocument();
  });

  it("keeps the way back of a used-up record beside its place", () => {
    mockPhoneViewport();
    renderOverview({ item: item({}), storages: [shelf, consumed] });

    const first = within(screen.getByTestId("item-fields"));
    expect(first.getByText("Out of stock")).toBeInTheDocument();
    expect(
      first.getByText(/brings it back to a location/i),
    ).toBeInTheDocument();
  });
});
