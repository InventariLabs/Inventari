import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { RunIngredientsCard } from "./RunIngredientsCard";
import { productionOrder, productionOrderLine } from "@/test/factories/maker";
import type { ProductionOrder } from "@/modules/maker/types/maker";

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useMakerSettings: () => ({ data: { reference_direction: "SAVINGS" } }),
}));

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

const belly = productionOrderLine({
  id: "belly",
  child_template_name: "Pork belly",
  consumed_qty: "4.7",
  unit_cost_snapshot: "22",
  cost_source: "fifo",
});
const salt = productionOrderLine({
  id: "salt",
  child_template_name: "Curing salt",
  consumed_qty: "0.094",
  unit_cost_snapshot: "8",
  cost_source: "fifo",
});
const bayLeaf = productionOrderLine({
  id: "bay",
  child_template_name: "Bay leaf",
  consumed_qty: "5",
  unit: "pcs",
  unit_cost_snapshot: null,
  cost_source: "none",
});

const run = (over: Partial<ProductionOrder> = {}) =>
  productionOrder({
    status: "COMPLETED",
    actual_qty: "4",
    total_cost: "104.15",
    lines: [belly, salt],
    ...over,
  });

const card = () => screen.getByTestId("maker-run-ingredients");

describe("what went into a closed run", () => {
  it("lists each ingredient once with its amount, its cost and the total", () => {
    render(<RunIngredientsCard order={run()} isPhone={false} />);

    const rows = screen.getAllByTestId("maker-ingredient-row");
    expect(rows.map((row) => row.textContent?.replace(/\s/g, " "))).toEqual([
      "Pork belly4.7 kgPLN 103.40",
      "Curing salt94 gPLN 0.75",
    ]);
    expect(screen.getByTestId("maker-run-total")).toHaveTextContent(
      "TotalPLN 104.15",
    );
    expect(screen.queryByTestId("maker-other-costs-row")).toBeNull();
  });

  it("says an ingredient has no price, on its line and under the total", () => {
    render(
      <RunIngredientsCard
        order={run({ lines: [belly, bayLeaf] })}
        isPhone={false}
      />,
    );

    const bay = screen.getAllByTestId("maker-ingredient-row")[1];
    expect(bay).toHaveTextContent("—");
    expect(bay).toHaveTextContent("no cost recorded");
    // Water from the tap has no cost either, and was never on a shelf.
    const gap = screen.getByText(/missing from this total/);
    expect(gap).toHaveTextContent("1 ingredient has no recorded cost");
    expect(gap).toHaveTextContent("Bay leaf");
    expect(bay).not.toHaveTextContent("stock");
    expect(gap).not.toHaveTextContent("stock");
  });

  it("says what the records did not hold, on the line", () => {
    render(
      <RunIngredientsCard
        order={run({ lines: [{ ...belly, shortfall_qty: "0.2" }, salt] })}
        isPhone={false}
      />,
    );

    expect(screen.getByTestId("maker-line-shortfall")).toHaveTextContent(
      "200 g",
    );
  });

  it("carries the labour and overhead no line does", () => {
    render(
      <RunIngredientsCard
        order={run({ total_cost: "134.15" })}
        isPhone={false}
      />,
    );

    expect(screen.getByTestId("maker-other-costs-row")).toHaveTextContent(
      "PLN 30.00",
    );
  });

  it.each(["CANCELLED", "REVERSED"] as const)(
    "lists what a %s run put back",
    (status) => {
      render(<RunIngredientsCard order={run({ status })} isPhone={false} />);

      expect(card()).toHaveTextContent("Ingredients taken and put back");
      expect(screen.queryByTestId("maker-run-margin")).toBeNull();
    },
  );

  it("draws nothing for a run cancelled before it took anything", () => {
    render(
      <RunIngredientsCard
        order={run({ status: "CANCELLED", lines: [] })}
        isPhone={false}
      />,
    );

    expect(screen.queryByTestId("maker-run-ingredients")).toBeNull();
  });

  it("says what the run saved or earned on what came out", () => {
    render(
      <RunIngredientsCard
        order={run({
          result_per_unit: "1.50",
          reference_price_snapshot: "27.54",
          output_uom_symbol: "kg",
        })}
        isPhone={false}
      />,
    );

    const result = screen.getByTestId("maker-run-margin");
    expect(result).toHaveTextContent("PLN 6.00");
    expect(result).toHaveTextContent(
      "Shop price minus the cost to make it, counting all of it at PLN 27.54 per kg",
    );
  });

  it("says which part of the cost could not go on the shelf", () => {
    render(
      <RunIngredientsCard
        order={run({ unshelved_cost: "0.50" })}
        isPhone={false}
      />,
    );

    expect(
      screen.getByText(/PLN 0\.50 of this cost is not in stock/),
    ).toBeInTheDocument();
  });

  it("says what output gone before the close took above the cost", () => {
    render(
      <RunIngredientsCard
        order={run({ unshelved_cost: "-2.52" })}
        isPhone={false}
      />,
    );

    expect(
      screen.getByText(/left at PLN 2\.52 more than it came to cost/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/not in stock/)).toBeNull();
  });

  it("is one folded row with the total on a phone", () => {
    render(<RunIngredientsCard order={run()} isPhone />);

    const toggle = screen.getByTestId("maker-run-ingredients-toggle");
    expect(toggle).toHaveTextContent("Ingredients and cost");
    expect(toggle).toHaveTextContent("PLN 104.15");
    expect(card()).not.toHaveAttribute("open");

    fireEvent.click(toggle);
    expect(card()).toHaveAttribute("open");
  });
});
