import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { ProductionOrderStats } from "./ProductionOrderStats";
import { productionOrder, productionOrderLine } from "@/test/factories/maker";
import type { ProductionOrder } from "@/modules/maker/types/maker";

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

const baseOrder = productionOrder({
  id: "po-1",
  total_cost: "125.50",
  created_at: "2026-04-02T12:00:00Z",
  production_date: "2026-04-03",
  planned_qty: "10",
});

const order = (over: Partial<ProductionOrder>) => ({
  ...baseOrder,
  ...over,
});

const flour = productionOrderLine({
  child_template_name: "Flour",
  unit_cost_snapshot: "18",
  cost_source: "fifo",
});
const oil = productionOrderLine({
  id: "line-2",
  child_template_name: "Olive Oil",
  unit_cost_snapshot: null,
  cost_source: "none",
});

const started = (over: Partial<ProductionOrder>) =>
  order({
    status: "IN_PROGRESS",
    started_on: "2026-04-03",
    total_cost: null,
    material_cost: "108.00",
    lines: [flour, oil],
    ...over,
  });

describe("the figures of an open run", () => {
  it("shows a planned run's cost, its day and when it was made", () => {
    render(<ProductionOrderStats order={baseOrder} />);

    // A draft's total stays empty until the run closes, and the figure says so.
    expect(screen.getByText("Total cost after closing")).toBeInTheDocument();
    expect(screen.getByText("Created")).toBeInTheDocument();
    expect(screen.getByText("Production date")).toBeInTheDocument();
  });

  it("names the batch the run put its output into, beside its day", () => {
    render(<ProductionOrderStats order={order({ output_lot_name: "B-01" })} />);

    expect(screen.getByText("Output batch: B-01")).toBeInTheDocument();
  });

  it("renders an em dash when there is no production date", () => {
    render(<ProductionOrderStats order={order({ production_date: null })} />);

    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("shows what a started run's ingredients cost so far", () => {
    render(<ProductionOrderStats order={started({ lines: [flour] })} />);

    expect(screen.getByText("Ingredient cost")).toBeInTheDocument();
    expect(screen.getByText("Started")).toBeInTheDocument();
    expect(screen.getByText(/108\.00/)).toBeInTheDocument();
    expect(screen.queryByText(/missing from this total/i)).toBeNull();
  });

  it("names the ingredient a started run's cost leaves out", () => {
    render(<ProductionOrderStats order={started({})} />);

    const note = screen.getByText(/missing from this total/i);
    expect(note).toHaveTextContent("1 ingredient");
    expect(note).toHaveTextContent("Olive Oil");
  });
});
