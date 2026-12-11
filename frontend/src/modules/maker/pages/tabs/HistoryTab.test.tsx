import type { ReactNode } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { HistoryTab } from "./HistoryTab";
import type { MakerRecipe } from "@/modules/maker/types/maker";

// Both layouts at once: these tests hold the table and the cards to the
// same content, and each screen shows one of the two.
vi.mock("@/components/ui/TableOrCards", () => ({
  TableOrCards: (p: { table: ReactNode; cards: ReactNode }) => (
    <>
      {p.table}
      {p.cards}
    </>
  ),
}));

const read = vi.hoisted(() => ({
  failed: false,
  items: [] as unknown[],
  refetch: vi.fn(),
}));

// The result's name follows the organization's setting; these screens read
// it through the settings hook, which needs the module and query providers.
vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useMakerSettings: () => ({ data: { reference_direction: "SAVINGS" } }),
}));

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useProductionOrders: () => ({
    data: read.failed
      ? undefined
      : { items: read.items, total: read.items.length },
    isLoading: false,
    isError: read.failed,
    refetch: read.refetch,
  }),
}));

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

const recipe = { id: "r-1", output_template_id: "tpl-1" } as MakerRecipe;

function renderTab() {
  return render(
    <MemoryRouter>
      <HistoryTab recipe={recipe} />
    </MemoryRouter>,
  );
}

describe("HistoryTab", () => {
  afterEach(() => {
    read.failed = false;
    read.items = [];
    read.refetch.mockClear();
  });

  it("says the recipe has no runs yet when the list came back empty", () => {
    renderTab();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.getByText("No batches for this recipe yet."),
    ).toBeInTheDocument();
  });

  it("does not claim the recipe has no runs when the read failed", () => {
    read.failed = true;
    renderTab();

    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(read.refetch).toHaveBeenCalledTimes(1);
  });

  it("writes the result's definition where the phone's cards show it too", () => {
    // The definition was a hover title on the desktop table's heading; the
    // phone's cards, which hide that table, said only "Savings vs shop
    // price per unit" with nothing to say what that is.
    read.items = [
      {
        id: "ord-1",
        status: "COMPLETED",
        planned_qty: "5",
        actual_qty: "5",
        output_uom_symbol: "kg",
        unit_cost_snapshot: "2",
        unit_cost: "2",
        result_per_unit: "1.5",
        total_cost: "10",
        created_at: "2026-01-01T00:00:00Z",
        completed_at: "2026-01-02T00:00:00Z",
      },
    ];
    renderTab();

    expect(
      screen.getByText(
        "Savings vs shop price: Shop price minus the cost to make it",
      ),
    ).toBeInTheDocument();
    const heading = screen.getByRole("columnheader", {
      name: /Savings vs shop price per unit/,
    });
    expect(heading).not.toHaveAttribute("title");
    expect(heading).toHaveAccessibleDescription(
      "Savings vs shop price: Shop price minus the cost to make it",
    );
  });

  it("keeps a gram run's unit cost at the places it was recorded with", () => {
    read.items = [
      {
        id: "ord-1",
        status: "COMPLETED",
        planned_qty: "675",
        actual_qty: "675",
        output_uom_symbol: "g",
        unit_cost_snapshot: "0.007",
        unit_cost: "0.007",
        result_per_unit: null,
        total_cost: "4.72",
        created_at: "2026-01-01T00:00:00Z",
        completed_at: "2026-01-02T00:00:00Z",
      },
    ];
    renderTab();

    // The table and the phone's card carry the same figure.
    expect(screen.getAllByText("PLN 0.007")).toHaveLength(2);
    expect(screen.queryByText("PLN 0.01")).toBeNull();
  });

  it("keeps a gram run's result per unit below a grosz", () => {
    read.items = [
      {
        id: "ord-1",
        status: "COMPLETED",
        planned_qty: "675",
        actual_qty: "675",
        output_uom_symbol: "g",
        unit_cost_snapshot: "0.0007",
        unit_cost: "0.0007",
        result_per_unit: "0.0093",
        total_cost: "0.47",
        created_at: "2026-01-01T00:00:00Z",
        completed_at: "2026-01-02T00:00:00Z",
      },
    ];
    renderTab();

    // The table and the phone's card carry the same figure.
    expect(screen.getAllByText("PLN 0.0093")).toHaveLength(2);
    expect(screen.queryByText("PLN 0.01")).toBeNull();
  });

  it("calls the figure beside a run from ingredients its estimate", () => {
    read.items = [
      {
        id: "ord-1",
        status: "COMPLETED",
        planned_qty: "5",
        planned_is_estimate: true,
        actual_qty: "4",
        output_uom_symbol: "kg",
        unit_cost_snapshot: "2",
        unit_cost: "2",
        result_per_unit: null,
        total_cost: "10",
        created_at: "2026-01-01T00:00:00Z",
        completed_at: "2026-01-02T00:00:00Z",
      },
    ];
    renderTab();

    expect(screen.getByText(/estimated: 5/)).toBeInTheDocument();
    expect(screen.queryByText(/planned: 5/)).not.toBeInTheDocument();
  });

  it("states a run's cost unknown when an ingredient had no price, and names it", () => {
    read.items = [
      {
        id: "ord-1",
        status: "COMPLETED",
        planned_qty: "5",
        actual_qty: "5",
        output_uom_symbol: "kg",
        unit_cost_snapshot: "0",
        unit_cost: "0",
        result_per_unit: null,
        total_cost: "0",
        uncosted_ingredients: 1,
        uncosted_ingredient_names: ["Damson plums"],
        created_at: "2026-01-01T00:00:00Z",
        completed_at: "2026-01-02T00:00:00Z",
      },
    ];
    renderTab();

    // Both layouts say the figures are unknown, and name the ingredient.
    expect(screen.queryByText(/0\.00/)).toBeNull();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText("No price yet: Damson plums")).toHaveLength(2);
  });

  it("withholds the unit cost a partial batch total would divide", () => {
    read.items = [
      {
        id: "ord-1",
        status: "COMPLETED",
        planned_qty: "5",
        actual_qty: "5",
        output_uom_symbol: "kg",
        unit_cost_snapshot: "2",
        unit_cost: "2",
        result_per_unit: null,
        total_cost: "10",
        uncosted_ingredients: 1,
        uncosted_ingredient_names: ["Damson plums"],
        created_at: "2026-01-01T00:00:00Z",
        completed_at: "2026-01-02T00:00:00Z",
      },
    ];
    renderTab();

    // The batch total keeps its priced part, marked as partial; the rate
    // per unit it would divide refuses, and the note says why.
    expect(screen.getAllByText("PLN 10.00").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(2);
    expect(
      screen.getAllByText(
        "1 ingredient has no price yet: there is no cost per unit, and the total leaves it out.",
      ).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("reads the unit cost the run closed at, not a snapshot rounded before it", () => {
    // 600 g at 0.014967 a gram closed at 0.014967; a four-place 0.0150 read
    // as 0.02 while the run page said 0.01.
    read.items = [
      {
        id: "ord-1",
        status: "COMPLETED",
        planned_qty: "600",
        actual_qty: "600",
        output_uom_symbol: "g",
        unit_cost: "0.014967",
        unit_cost_snapshot: "0.0150",
        result_per_unit: null,
        total_cost: "8.98",
        created_at: "2026-01-01T00:00:00Z",
        completed_at: "2026-01-02T00:00:00Z",
      },
    ];
    renderTab();

    expect(screen.getAllByText(/0\.01/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/0\.02/)).toBeNull();
  });

  it("dates a run by the day the Runs list gives it, in the table and the cards", () => {
    // Recorded on 5 Jan as made on 2 Jan:
    // the day the run was made, not the day it was recorded.
    read.items = [
      {
        id: "ord-1",
        status: "COMPLETED",
        planned_qty: "5",
        actual_qty: "5",
        output_uom_symbol: "kg",
        unit_cost_snapshot: "2",
        unit_cost: "2",
        result_per_unit: "1.5",
        total_cost: "10",
        production_date: "2026-01-02",
        created_at: "2026-01-05T10:00:00Z",
        completed_at: "2026-01-05T10:00:00Z",
      },
    ];
    renderTab();

    expect(screen.getAllByText("Jan 2, 2026")).toHaveLength(2);
    expect(screen.queryByText("Jan 5, 2026")).not.toBeInTheDocument();
  });
});
