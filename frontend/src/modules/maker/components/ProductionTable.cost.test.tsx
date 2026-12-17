import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ProductionTable } from "./ProductionTable";
import type { ProductionOrder } from "@/modules/maker/types/maker";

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
  number: "PR/2026/0001",
  planned_qty: "1",
  planned_is_estimate: false,
  actual_qty: "1",
  overproduced: false,
  scrap_qty: null,
  output_location_id: "loc-1",
  status: "COMPLETED",
  total_cost: "8.12",
  production_date: new Date().toISOString().slice(0, 10),
  notes: null,
  created_by: null,
  completed_by: null,
  created_at: "2026-01-01T00:00:00Z",
  completed_at: new Date().toISOString(),
  cancel_reason: null,
  produced_item_id: null,
  produced_item_name: null,
  unit_cost_snapshot: null,
  reference_price_snapshot: null,
  result_per_unit: "2",
  result_per_batch: "2",
  lines: [],
  uncosted_ingredients: 2,
  uncosted_ingredient_names: ["Woda", "Sól"],
  good_batch: false,
};

describe("ProductionTable — a cost with a gap note", () => {
  it("top-aligns the row so the figure stays level with its row", () => {
    render(
      <MemoryRouter>
        <ProductionTable orders={[order]} isDuplicating={false} />
      </MemoryRouter>,
    );

    const costCell = screen.getAllByRole("cell")[3];
    expect(costCell.querySelector("p")).not.toBeNull();
    expect(costCell.closest("tr")).toHaveClass("align-top");
    expect(costCell.className).not.toContain("align-top");
  });
});
