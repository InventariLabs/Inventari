import { describe, expect, it } from "vitest";
import { render, screen } from "@/test/utils";
import { serveLocations } from "@/test/serveLocations";
import type { StockQuantRow } from "@/lib/api/stockQuants";
import { StockQuantsTable } from "./StockQuantsTable";

const row = (overrides: Partial<StockQuantRow>): StockQuantRow => ({
  id: "q1",
  product_template_id: "jam",
  location_id: "home",
  lot_id: null,
  quantity: "5.000",
  reserved_quantity: "0.000",
  available_quantity: "5.000",
  product_name: "Plum jam",
  uom_symbol: null,
  location_name: "Shelf A",
  lot_name: null,
  lot_status: null,
  expiry_date: null,
  expiry_date_varies: false,
  at_partner_name: null,
  ...overrides,
});

describe("the stock list's rows at a partner", () => {
  it("counts them in the quantity and says why none of it is available", async () => {
    serveLocations([
      { id: "home", name: "Shelf A", parent_id: null },
      {
        id: "cafe",
        name: "Café Lipowa",
        parent_id: null,
        at_partner_name: "Lipowa",
      },
    ]);

    render(
      <StockQuantsTable
        rows={[
          row({}),
          row({
            id: "q2",
            location_id: "cafe",
            location_name: "Café Lipowa",
            quantity: "7.000",
            available_quantity: "0.000",
            at_partner_name: "Lipowa",
          }),
        ]}
      />,
    );

    const atTheCafe = await screen.findByRole("row", {
      name: /Café Lipowa · at Lipowa/,
    });
    expect(atTheCafe).toHaveTextContent("7");
    expect(atTheCafe).toHaveTextContent(/0.*at Lipowa$/);
    expect(screen.getByRole("row", { name: /^Shelf A/ })).not.toHaveTextContent(
      "at Lipowa",
    );
  });
});

describe("two records of one product on one shelf that name no batch", () => {
  it("are told apart by the date each one expires", async () => {
    serveLocations([{ id: "home", name: "Shelf A", parent_id: null }]);

    render(
      <StockQuantsTable
        rows={[
          row({ expiry_date: "2024-03-15" }),
          row({ id: "q2", expiry_date: "2024-06-30" }),
        ]}
      />,
    );

    expect(await screen.findAllByText(/^Expires /)).toHaveLength(2);
    expect(screen.getByText(/Mar 15, 2024/)).toBeInTheDocument();
    expect(screen.getByText(/Jun 30, 2024/)).toBeInTheDocument();
  });
});

describe("a row whose date does not hold for all of it", () => {
  it("says the date is the earliest, not the whole quantity's", async () => {
    serveLocations([{ id: "home", name: "Shelf A", parent_id: null }]);

    render(
      <StockQuantsTable
        rows={[row({ expiry_date: "2027-01-23", expiry_date_varies: true })]}
      />,
    );

    expect(
      await screen.findByText(
        "Earliest expiry Jan 23, 2027, not for the whole quantity",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Expires /)).not.toBeInTheDocument();
  });
});
