import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ProductionTable } from "./ProductionTable";
import type { ProductionOrder } from "@/modules/maker/types/maker";

// The result's name follows the organization's setting; these screens read
// it through the settings hook, which needs the module and query providers.
vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useMakerSettings: () => ({ data: { reference_direction: "SAVINGS" } }),
}));

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

const order: ProductionOrder = {
  id: "ord-1",
  organization_id: "org-1",
  output_template_id: "tpl-1",
  output_template_name: "Jar",
  recipe_id: null,
  number: null,
  planned_qty: "5",
  planned_is_estimate: false,
  actual_qty: null,
  overproduced: false,
  scrap_qty: null,
  output_location_id: "loc-1",
  status: "DRAFT",
  total_cost: null,
  production_date: null,
  notes: null,
  created_by: null,
  completed_by: null,
  created_at: "2026-01-01T00:00:00Z",
  completed_at: null,
  cancel_reason: null,
  produced_item_id: null,
  produced_item_name: null,
  unit_cost_snapshot: null,
  reference_price_snapshot: null,
  result_per_unit: null,
  result_per_batch: null,
  lines: [],
  uncosted_ingredients: 0,
  good_batch: false,
};

/**
 * The row opened its order from a `<tr onClick>`; the link in the name was
 * the keyboard's only way in and the row click was a duplicate that ate
 * middle clicks and "open in a new tab". The link is the only way in now,
 * as it is on the equipment and inventory lists.
 */
describe("ProductionTable — the row opens through a link", () => {
  const renderRouted = (orders: ProductionOrder[]) =>
    render(
      <MemoryRouter initialEntries={["/maker/production"]}>
        <Routes>
          <Route
            path="/maker/production"
            element={
              <ProductionTable
                orders={orders}

                isDuplicating={false}
              />
            }
          />
          <Route path="/maker/production/:id" element={<p>ORDER DETAIL</p>} />
        </Routes>
      </MemoryRouter>,
    );

  it("gives every row one link named after its product", () => {
    renderRouted([
      order,
      { ...order, id: "ord-2", output_template_name: "Bottle" },
    ]);

    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Jar" })).toHaveAttribute(
      "href",
      "/maker/production/ord-1",
    );
  });

  it("does not navigate when the click lands on the row, not the link", () => {
    renderRouted([order]);

    fireEvent.click(screen.getAllByRole("row")[1]);

    expect(screen.queryByText("ORDER DETAIL")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Jar" })).toBeInTheDocument();
  });
});

describe("ProductionTable — the price cell", () => {
  it("keeps the cost level with the rest of the row", () => {
    render(
      <MemoryRouter>
        <ProductionTable orders={[order]} isDuplicating={false} />
      </MemoryRouter>,
    );

    const costCell = screen.getAllByRole("cell")[3];
    expect(costCell.className).not.toContain("align-top");
  });
});

describe("ProductionTable — the result column", () => {
  it("says what the result is under the table, not in a hover title", () => {
    render(
      <MemoryRouter>
        <ProductionTable orders={[order]} isDuplicating={false} />
      </MemoryRouter>,
    );

    const heading = screen.getByRole("columnheader", {
      name: "Savings vs shop price",
    });
    expect(heading).not.toHaveAttribute("title");
    expect(
      screen.getByText(
        "Savings vs shop price: Shop price minus the cost to make it",
      ),
    ).toBeInTheDocument();
    expect(heading).toHaveAccessibleDescription(
      "Savings vs shop price: Shop price minus the cost to make it",
    );
  });
});

describe("ProductionTable — what a completed run made", () => {
  it("shows the quantity that came out instead of the planned one", () => {
    render(
      <MemoryRouter>
        <ProductionTable
          orders={[
            {
              ...order,
              status: "COMPLETED",
              planned_qty: "10",
              actual_qty: "12",
              output_uom_symbol: "pcs",
            },
          ]}
          isDuplicating={false}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("columnheader", { name: "Quantity" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "12 pcs." })).toBeInTheDocument();
    expect(screen.queryByText("10 pcs.")).not.toBeInTheDocument();
  });
});

describe("ProductionTable — the day under a run", () => {
  const renderRows = (orders: ProductionOrder[]) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <ProductionTable orders={orders} isDuplicating={false} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it("calls an estimated output estimated, not planned", () => {
    renderRows([{ ...order, planned_is_estimate: true }]);

    expect(screen.getByText(/Estimated: 5/)).toBeInTheDocument();
  });

  it("reads the planned day of a draft, not the day it was created", () => {
    renderRows([{ ...order, production_date: "2026-03-27" }]);

    expect(screen.getByText(/Planned for/)).toHaveTextContent(/27/);
    expect(screen.queryByText(/Jan/)).not.toBeInTheDocument();
  });

  it("keeps the creation day of a draft nobody dated", () => {
    renderRows([order]);

    expect(screen.queryByText(/Planned for/)).not.toBeInTheDocument();
    expect(screen.getByText(/Jan/)).toBeInTheDocument();
  });

  it("reads a cancelled run on its own day, not the day it was created", () => {
    renderRows([
      {
        ...order,
        status: "CANCELLED",
        production_date: "2026-03-27",
        started_on: "2026-03-27",
      },
    ]);

    expect(screen.getByText(/27/)).toBeInTheDocument();
    expect(screen.queryByText(/Jan/)).not.toBeInTheDocument();
  });

  it("reads a cancelled run with no planned day on the day it was started", () => {
    renderRows([
      {
        ...order,
        status: "CANCELLED",
        production_date: null,
        started_on: "2026-03-24",
      },
    ]);

    expect(screen.getByText(/24/)).toBeInTheDocument();
    expect(screen.queryByText(/Jan/)).not.toBeInTheDocument();
  });

  it("reads a reversed run on the day it was made, not the day it was created", () => {
    renderRows([
      {
        ...order,
        status: "REVERSED",
        production_date: "2026-03-27",
        completed_at: "2026-03-28T09:00:00Z",
      },
    ]);

    expect(screen.getByText(/27/)).toBeInTheDocument();
    expect(screen.queryByText(/Jan/)).not.toBeInTheDocument();
  });

  it("does not announce a sort the shown days do not follow", () => {
    renderRows([{ ...order, production_date: "2026-03-27" }]);

    expect(
      screen.getByRole("columnheader", { name: "Date" }),
    ).not.toHaveAttribute("aria-sort");
  });

  it("reads the day a run in progress was started", () => {
    renderRows([{ ...order, status: "IN_PROGRESS", started_on: "2026-03-24" }]);

    expect(screen.getByText(/Started/)).toHaveTextContent(/24/);
  });

  it("says what to do next with what is being made, and nothing elsewhere", () => {
    const steps = [
      { text: "Rub in the salt", done_on: "2026-03-24" },
      { text: "Rinse and dry", done_on: null },
    ];
    renderRows([
      { ...order, status: "IN_PROGRESS", started_on: "2026-03-24", steps },
      { ...order, id: "ord-2", steps },
    ]);

    const lines = screen.getAllByTestId("maker-order-next-step");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveTextContent(/^Next: Rinse and dry · /);
  });
});
