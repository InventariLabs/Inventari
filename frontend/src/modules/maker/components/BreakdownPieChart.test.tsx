import { describe, it, expect, vi } from "vitest";
import { within } from "@testing-library/react";
import { render, screen } from "@/test/utils";
import { BreakdownPieChart } from "./BreakdownPieChart";
import type { CostBreakdownResponse } from "@/modules/maker/types/maker";

const library = vi.hoisted(() => ({ loads: 0 }));

// The chart itself needs a measured box; these tests are about its legend and
// about when the library is asked for.
vi.mock("recharts", () => {
  library.loads += 1;
  return {
    PieChart: () => null,
    Pie: () => null,
    Cell: () => null,
    Tooltip: () => null,
    ResponsiveContainer: () => <div data-testid="donut" />,
  };
});

const longName = "N".repeat(80);

const breakdown: CostBreakdownResponse = {
  output_template_id: "tpl-jam",
  planned_qty: "4",
  total_cost: "10.00",
  ingredients_cost: "10.00",
  fixed_cost: "0.00",
  labour_cost: "0.00",
  recipe_state: "has_lines",
  recipe_id: "recipe-jam",
  entries: [
    {
      child_template_id: "7e92e269-03c1-4b0f-9a11-abcdefabcdef",
      child_template_name: longName,
      consumed_qty: "4.000000",
      unit: "kg",
      unit_cost: "2.50",
      cost: "10.00",
      percentage_of_total: "100.00",
      cost_source: "avco",
    },
  ],
  missing_cost_lines: [],
};

// First in the file: once a test has drawn a chart the library stays loaded.
describe("BreakdownPieChart — the chart library waits for a chart", () => {
  it("is not loaded with the component, only when there is a chart to draw", async () => {
    const { rerender } = render(
      <BreakdownPieChart breakdown={{ ...breakdown, entries: [] }} />,
    );
    expect(library.loads).toBe(0);

    rerender(<BreakdownPieChart breakdown={breakdown} />);

    expect(await screen.findByTestId("donut")).toBeInTheDocument();
    expect(library.loads).toBe(1);
  });
});

describe("BreakdownPieChart — the legend follows its labels", () => {
  it("shows a long product name whole in a list that grows with it", () => {
    render(<BreakdownPieChart breakdown={breakdown} />);

    const legend = screen.getByRole("list");
    expect(legend).toHaveClass("flex-wrap");
    const label = within(legend).getByText(longName);
    expect(label).toHaveClass("row-name");
  });

  it("lists a product taken on two lines once for each, under its own key", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const [entry] = breakdown.entries;

    render(
      <BreakdownPieChart
        breakdown={{ ...breakdown, entries: [entry, { ...entry }] }}
      />,
    );

    expect(
      within(screen.getByRole("list")).getAllByText(longName),
    ).toHaveLength(2);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
