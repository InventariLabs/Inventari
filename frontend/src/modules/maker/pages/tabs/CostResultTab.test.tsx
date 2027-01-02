import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryWrapper } from "@/test/queryWrapper";
import { signInWith, signOut } from "@/test/auth";
import { CostResultTab } from "./CostResultTab";
import { withLanguage } from "@/test/mocks/i18n";
import { mockPhoneViewport } from "@/test/viewport";
import type {
  CostBreakdownResponse,
  MakerRecipe,
} from "@/modules/maker/types/maker";

// The chart says nothing about the figures under test.
vi.mock("@/modules/maker/components/BreakdownPieChart", () => ({
  BreakdownPieChart: () => null,
}));

vi.mock("@/modules/maker/components/CostLinesEditor", () => ({
  CostLinesEditor: () => null,
}));

let breakdown: CostBreakdownResponse | undefined;
const costRead = vi.hoisted(() => ({ failed: false, refetch: vi.fn() }));

vi.mock("@/modules/maker/hooks/useBom", () => ({
  useBomCostEstimate: () => ({
    data: costRead.failed ? undefined : breakdown,
    isLoading: false,
    isError: costRead.failed,
    refetch: costRead.refetch,
  }),
}));

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useMakerSettings: () => ({ data: { reference_direction: "SAVINGS" } }),
  useUpdateMakerRecipe: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

const entry = {
  child_template_id: "tpl-oats",
  child_template_name: "Oats",
  consumed_qty: "2.000000",
  unit: "kg",
  unit_cost: null,
  cost: null,
  percentage_of_total: null,
  cost_source: "none",
};

const recipe: MakerRecipe = {
  id: "r-1",
  organization_id: "org-1",
  output_template_id: "tpl-1",
  name: "Granola Bars",
  batch_yield_qty: "5",
  batch_yield_uom_id: null,
  process_steps: null,
  reference_price: "9.00",
  is_default: true,
  consumption_rule: "WARN",
  source_recipe_id: null,
  source_snapshot_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  output_template_name: "Granola Bars 500g",
  cost_lines: [],
  lines: [],
  estimated_unit_cost: null,
};

function renderTab(onAddPrices?: () => void) {
  render(
    <QueryWrapper>
      <CostResultTab recipe={recipe} onAddPrices={onAddPrices} />
    </QueryWrapper>,
  );
}

describe("CostResultTab when nobody has priced the ingredients", () => {
  beforeEach(() => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    breakdown = {
      output_template_id: "tpl-1",
      planned_qty: "1",
      total_cost: "0.00",
      ingredients_cost: "0.00",
      fixed_cost: "0.00",
      labour_cost: "0.00",
      entries: [entry, { ...entry, child_template_id: "tpl-honey" }],
      missing_cost_lines: ["tpl-oats", "tpl-honey"],
      recipe_state: "has_lines",
      recipe_id: "recipe-granola",
    };
  });

  afterEach(() => {
    signOut();
  });

  it("refuses a unit cost instead of announcing zero", () => {
    // Measured: the ingredient row read "—" and the tile above it read
    // "$0.00 · per unit", while the REFERENCE PRICE tile beside it answered
    // the same kind of gap with "—".
    renderTab();

    // Scoped to the tile: the fixed-cost total lives in the section below
    // (inside the lines editor), so this tile is the only figure here.
    // The tile names the figure an estimate: layer rates today, not a
    // run's measurement — the same word the catalog card uses.
    const tile = screen.getByText("Estimated unit cost").closest("div");
    expect(tile).not.toBeNull();
    expect(tile?.textContent).not.toMatch(/0[.,]00/);
    expect(tile?.textContent).toContain("—");
  });

  it("says how many ingredients the figure is missing", () => {
    renderTab();

    expect(
      screen.getAllByText(
        "None of the 2 ingredients has a price — there is nothing to add up.",
      ).length,
    ).toBeGreaterThan(0);
  });

  it("does not compute savings against a cost it refused to state", () => {
    renderTab();

    expect(screen.queryByText(/Savings vs shop price:/)).toBeNull();
  });
});

describe("CostResultTab's typed price", () => {
  beforeEach(() => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
  });

  afterEach(() => {
    signOut();
  });

  it("is named for the reference direction and says what it is for", () => {
    renderTab();

    expect(screen.getByText("Shop price")).toBeInTheDocument();
    expect(
      screen.getByText(/costs in a shop\. The savings are worked out from it/),
    ).toBeInTheDocument();
  });

  it("offers the price editor to an account whose save the server accepts", () => {
    renderTab();

    expect(screen.getByTestId("maker-ref-price-edit")).toBeInTheDocument();
  });

  it("states the cost and the price as two figures of one strip", () => {
    renderTab();

    for (const label of ["Estimated unit cost", "Shop price"]) {
      expect(screen.getByText(label).nextElementSibling).toHaveClass(
        "stat-figure",
      );
    }
  });

  it("sizes the reference price editor like its fields", () => {
    renderTab();

    const edit = screen.getByTestId("maker-ref-price-edit");
    expect(edit).toHaveAccessibleName();
    fireEvent.click(edit);

    const input = screen.getByTestId("maker-ref-price-input");
    expect(input).toHaveClass("h-control", "md:h-10");
    expect(input).not.toHaveClass("h-8");
  });

  it("gives the price field and its buttons one height", () => {
    renderTab();
    fireEvent.click(screen.getByTestId("maker-ref-price-edit"));

    const input = screen.getByTestId("maker-ref-price-input");
    expect(input).toHaveClass("h-control", "md:h-10");
    expect(input).not.toHaveClass("h-8");
    for (const name of ["Save", "Cancel"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveClass("h-touch", "md:h-10");
      expect(button).not.toHaveClass("md:h-8");
    }
  });

  it("does not offer the price editor to a member who may not save it", () => {
    // The recipe PATCH asks maker:manage. Under maker:write alone the member
    // got the pencil, typed 7,50 and met a 403 on save.
    signInWith(["maker:read", "maker:write"]);
    renderTab();

    expect(
      screen.queryByTestId("maker-ref-price-edit"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Shop price")).toBeInTheDocument();
  });
});

describe("CostResultTab when some ingredients are priced", () => {
  beforeEach(() => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    breakdown = {
      output_template_id: "tpl-1",
      planned_qty: "1",
      total_cost: "10.00",
      ingredients_cost: "10.00",
      fixed_cost: "0.00",
      labour_cost: "0.00",
      entries: [
        { ...entry, unit_cost: "5.00", cost: "10.00", cost_source: "avco" },
        { ...entry, child_template_id: "tpl-honey" },
      ],
      missing_cost_lines: ["tpl-honey"],
      recipe_state: "has_lines",
      recipe_id: "recipe-granola",
    };
  });

  afterEach(() => {
    signOut();
  });

  it("says which ingredient is priced from the last purchase", () => {
    breakdown = {
      ...breakdown!,
      entries: [{ ...breakdown!.entries[0], cost_source: "last_purchase" }],
    };
    renderTab();

    expect(
      screen.getByText("price from the last purchase"),
    ).toBeInTheDocument();
  });

  it("states no unit cost from part of the recipe, naming what has no price", () => {
    const onAddPrices = vi.fn();
    renderTab(onAddPrices);

    const tile = screen.getByText("Estimated unit cost").closest("div");
    expect(tile?.textContent).toContain("—");
    expect(tile?.textContent).not.toMatch(/2[.,]00/);
    expect(
      screen.getByText(
        "1 ingredient has no price yet: there is no cost per unit, and the total leaves it out.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId("maker-cost-missing-prices")).toHaveTextContent(
      "No price yet: Oats",
    );
    fireEvent.click(screen.getByTestId("maker-cost-add-prices"));
    expect(onAddPrices).toHaveBeenCalled();
  });

  it.each([
    ["a read-only account", ["maker:read"]],
    [
      "an account that runs production but may not change the formula",
      ["maker:read", "maker:write"],
    ],
  ])("does not offer a price to fill in to %s", (_case, permissions) => {
    signInWith(permissions);
    renderTab(vi.fn());

    // The names are still information the reader may have; only the way to
    // change them is hidden, because the composition has no editor for it.
    expect(screen.getByTestId("maker-cost-missing-prices")).toHaveTextContent(
      "No price yet: Oats",
    );
    expect(
      screen.queryByTestId("maker-cost-add-prices"),
    ).not.toBeInTheDocument();
  });

  it("writes a small amount in grams, as the recipe does", () => {
    breakdown = {
      ...breakdown!,
      entries: [
        {
          ...entry,
          child_template_name: "Curing salt",
          consumed_qty: "0.018000",
          unit: "kg",
          unit_cost: "4.00",
          cost: "0.07",
          cost_source: "avco",
        },
      ],
      missing_cost_lines: [],
    };
    renderTab();

    expect(screen.getByText("18 g")).toBeInTheDocument();
    expect(screen.queryByText(/0[.,]018/)).toBeNull();
  });

  it("keeps the partial total and marks what it leaves out", () => {
    renderTab();

    expect(screen.getAllByText(/10[.,]00/).length).toBeGreaterThan(0);
    expect(
      screen.getByText(
        "1 ingredient has no price yet: there is no cost per unit, and the total leaves it out.",
      ),
    ).toBeInTheDocument();
  });

  it("reads the unit cost from the estimate's total, which already carries the fixed lines and the labour", () => {
    // 50.00 of ingredients + 10.00 fixed + 0.00 labour = 60.00 over a yield
    // of 5. Adding the recipe's own fixed line to a total that holds it
    // already would read 14.00.
    breakdown = {
      ...breakdown!,
      total_cost: "60.00",
      ingredients_cost: "50.00",
      fixed_cost: "10.00",
      entries: [
        { ...entry, unit_cost: "25.00", cost: "50.00", cost_source: "avco" },
      ],
      missing_cost_lines: [],
    };
    render(
      <QueryWrapper>
        <CostResultTab
          recipe={{
            ...recipe,
            cost_lines: [
              {
                id: "cl-1",
                recipe_id: "r-1",
                kind: "PACKAGING",
                label: "Jar",
                amount: "10.00",
                sort_order: 0,
              },
            ],
          }}
        />
      </QueryWrapper>,
    );

    const tile = screen.getByText("Estimated unit cost").closest("div");
    expect(tile?.textContent).toMatch(/12[.,]00/);
    expect(tile?.textContent).not.toMatch(/14[.,]00/);
  });

  it("keeps a gram product's unit cost at the places the server computed", () => {
    // The total is stored to grosze: 0.01 zł over a 2 g batch divides to
    // 0.005 a gram, while the same batch's unrounded total says 0.0075 —
    // the figure the recipe card shows.
    breakdown = {
      ...breakdown!,
      total_cost: "0.01",
      ingredients_cost: "0.01",
      unit_cost: "0.0075",
      entries: [
        {
          ...entry,
          unit_cost: "0.007",
          cost: "0.01",
          cost_source: "avco",
        },
      ],
      missing_cost_lines: [],
    };
    render(
      <QueryWrapper>
        <CostResultTab
          recipe={{
            ...recipe,
            batch_yield_qty: "2",
            output_template_name: "Seasoning 2 g",
          }}
        />
      </QueryWrapper>,
    );

    const tile = screen.getByText("Estimated unit cost").closest("div");
    expect(tile?.textContent).toMatch(/0[.,]0075/);
    expect(tile?.textContent).not.toMatch(/0[.,]005\b/);
  });

  it("shows the estimated unit cost in money, not six decimals", () => {
    // 11.17 / 12 = 0.930983 a piece: the tab read "0,930983 zł".
    breakdown = {
      ...breakdown!,
      total_cost: "11.18",
      unit_cost: "0.930983",
      ingredients_cost: "11.18",
      entries: [
        { ...entry, unit_cost: "1.005", cost: "11.18", cost_source: "avco" },
      ],
      missing_cost_lines: [],
    };
    render(
      <QueryWrapper>
        <CostResultTab recipe={{ ...recipe, batch_yield_qty: "12" }} />
      </QueryWrapper>,
    );

    const tile = screen.getByText("Estimated unit cost").closest("div");
    expect(tile?.textContent).toMatch(/0[.,]93/);
    expect(tile?.textContent).not.toMatch(/0[.,]930983/);
  });

  it("keeps a typed sale price at its rate and a margin the page adds up to", () => {
    // 0,125 zł a unit against 0,930983 a unit: the price reads 0,125,
    // the cost 0,93 and the margin -0,805 — not a price of 0,13 beside
    // -0,81, which 0,13 − 0,93 = −0,80 contradicts.
    breakdown = {
      ...breakdown!,
      total_cost: "11.18",
      unit_cost: "0.930983",
      ingredients_cost: "11.18",
      entries: [
        { ...entry, unit_cost: "1.005", cost: "11.18", cost_source: "avco" },
      ],
      missing_cost_lines: [],
    };
    render(
      <QueryWrapper>
        <CostResultTab recipe={{ ...recipe, reference_price: "0.125" }} />
      </QueryWrapper>,
    );

    expect(screen.getByText("0.125 ?")).toBeInTheDocument();
    const line = screen.getByText(/Savings vs shop price:/);
    expect(line.textContent).toMatch(/-0\.805\s*\?/);
    expect(line.textContent).not.toMatch(/0\.81/);
  });

  it("subtracts the price and cost the page prints, not their rounded-off parts", () => {
    // 10,004 prints as 10,00 and 0,936 prints as 0,94; the margin beside
    // them is 9,06, not the 9,07 the raw figures round to.
    breakdown = {
      ...breakdown!,
      total_cost: "4.68",
      unit_cost: "0.936",
      ingredients_cost: "4.68",
      entries: [
        { ...entry, unit_cost: "0.936", cost: "4.68", cost_source: "avco" },
      ],
      missing_cost_lines: [],
    };
    render(
      <QueryWrapper>
        <CostResultTab recipe={{ ...recipe, reference_price: "10.004" }} />
      </QueryWrapper>,
    );

    expect(screen.getByText("10.00 ?")).toBeInTheDocument();
    const line = screen.getByText(/Savings vs shop price:/);
    expect(line.textContent).toMatch(/9\.06\s*\? per /);
    expect(
      screen.getByText("Shop price minus the estimated cost"),
    ).toBeInTheDocument();
    expect(line.textContent).not.toMatch(/9\.07/);
  });

  it("reads the unit cost at the yield a run plans, not the stored four places", () => {
    // 56.1614 over the stored 0.8043 kg is 69.8263; a run plans 0.804 kg,
    // and the cost is the batch over that quantity: 69.85.
    breakdown = {
      ...breakdown!,
      total_cost: "56.16",
      unit_cost: "69.8263",
      ingredients_cost: "56.16",
      entries: [
        { ...entry, unit_cost: "23.6614", cost: "23.66", cost_source: "avco" },
      ],
      missing_cost_lines: [],
    };
    render(
      <QueryWrapper>
        <CostResultTab recipe={{ ...recipe, batch_yield_qty: "0.8043" }} />
      </QueryWrapper>,
    );

    const tile = screen.getByText("Estimated unit cost").closest("div");
    expect(tile?.textContent).toMatch(/69[.,]85/);
    expect(tile?.textContent).not.toMatch(/69[.,]8263/);
  });

  it("names the unit and the planned yield under one cost per unit", () => {
    // The cost tab, the recipe header and the new-batch sheet quote the same
    // batch: 39.65 over the 1.356 kg a run plans is 29.24 a kilogram.
    breakdown = {
      ...breakdown!,
      total_cost: "39.65",
      unit_cost: "29.233945",
      ingredients_cost: "39.65",
      entries: [
        { ...entry, unit_cost: "23.90", cost: "35.85", cost_source: "avco" },
      ],
      missing_cost_lines: [],
    };
    render(
      <QueryWrapper>
        <CostResultTab
          recipe={{
            ...recipe,
            batch_yield_qty: "1.3563",
            batch_yield_uom_symbol: "kg",
          }}
        />
      </QueryWrapper>,
    );

    const tile = screen.getByText("Estimated unit cost").closest("div");
    expect(tile?.textContent).toMatch(/29[.,]24/);
    expect(tile?.textContent).toContain("per kg — a batch makes 1.356 kg");
  });

  it("still states the savings, because the cost is a figure", () => {
    renderTab();

    // 9.00 reference − 10.00/5 unit cost = 7.00 saved per unit.
    expect(screen.getByText(/Savings vs shop price:/)).toBeInTheDocument();
  });

  it("keeps a gram product's result per unit out of whole groszy", () => {
    // 9.00 reference − 8.9907 a gram = 0.0093 saved on each gram; the
    // currency's two places read that as 0.01, a tenth more than it is.
    breakdown = {
      ...breakdown!,
      total_cost: "44.9535",
      ingredients_cost: "44.9535",
      unit_cost: "8.9907",
      entries: [
        {
          ...breakdown!.entries[0],
          unit_cost: "8.9907",
          cost: "44.9535",
          cost_source: "avco",
        },
      ],
      missing_cost_lines: [],
    };
    renderTab();

    const line = screen.getByText(/Savings vs shop price:/);
    expect(line.textContent).toMatch(/0[.,]0093/);
    expect(line.textContent).not.toMatch(/0[.,]01\b/);
  });

  it("shows a reference price below a grosz at the rate it was typed", () => {
    // A product kept in grams is sold by the gram, so 0.001 zł a gram is a
    // price. The currency's two places read it as 0.00 — as if it were free
    // — while the result beside it is measured against 0.001.
    breakdown = {
      ...breakdown!,
      total_cost: "0.4725",
      ingredients_cost: "0.4725",
      unit_cost: "0.0007",
      entries: [
        {
          ...breakdown!.entries[0],
          unit_cost: "0.0007",
          cost: "0.4725",
          cost_source: "avco",
        },
      ],
      missing_cost_lines: [],
    };
    render(
      <QueryWrapper>
        <CostResultTab
          recipe={{
            ...recipe,
            reference_price: "0.001",
            batch_yield_qty: "675",
            output_template_name: "Seasoning 675 g",
          }}
        />
      </QueryWrapper>,
    );

    expect(screen.getByText("0.001 ?")).toBeInTheDocument();
    const line = screen.getByText(/Savings vs shop price:/);
    expect(line.textContent).toMatch(/0[.,]0003/);
  });

  it("names ingredient amounts in the reader's unit language", async () => {
    // The cost tab kept its own convention: a raw symbol ("1 pcs") where
    // the shelf list next to it says "1 szt.". One formatter, one word.
    breakdown = {
      output_template_id: "tpl-1",
      planned_qty: "1",
      total_cost: "10.00",
      ingredients_cost: "10.00",
      fixed_cost: "0.00",
      labour_cost: "0.00",
      entries: [
        {
          ...entry,
          consumed_qty: "1.000000",
          unit: "pcs",
          unit_cost: "5.00",
          cost: "10.00",
          cost_source: "avco",
        },
      ],
      missing_cost_lines: [],
      recipe_state: "has_lines",
      recipe_id: "recipe-granola",
    };
    await withLanguage("pl", () => {
      renderTab();

      expect(screen.getByText("1 szt.")).toBeInTheDocument();
      expect(screen.queryByText(/1 pcs/)).not.toBeInTheDocument();
    });
  });
});

describe("CostResultTab when the estimate did not load", () => {
  beforeEach(() => {
    signInWith(["maker:read", "maker:write"]);
    costRead.failed = true;
    costRead.refetch.mockClear();
  });

  afterEach(() => {
    costRead.failed = false;
    signOut();
  });

  it("says so, with a retry, instead of leaving the breakdown out", () => {
    renderTab();

    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(costRead.refetch).toHaveBeenCalledTimes(1);
  });
});

describe("CostResultTab on a phone", () => {
  beforeEach(() => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    mockPhoneViewport();
    breakdown = {
      output_template_id: "tpl-1",
      planned_qty: "1",
      total_cost: "8.00",
      ingredients_cost: "8.00",
      fixed_cost: "0.00",
      labour_cost: "0.00",
      entries: [{ ...entry, cost: "8.00", cost_source: "last_purchase" }],
      missing_cost_lines: [],
      recipe_state: "has_lines",
      recipe_id: "recipe-granola",
    };
  });

  afterEach(() => {
    signOut();
  });

  it("lists each ingredient as a row in one frame, its total the last row", () => {
    renderTab();

    const frame = screen
      .getByRole("heading", { level: 2, name: "Ingredients" })
      .closest("section");
    expect(frame).toHaveTextContent("Oats");
    expect(frame).toHaveTextContent("2 kg");
    expect(frame?.querySelector("dt")).toHaveTextContent("Total");
  });

  it("changes the typed price from a row under the figures", () => {
    renderTab();

    fireEvent.click(
      screen.getByRole("button", { name: "Edit the shop price" }),
    );

    expect(screen.getByTestId("maker-ref-price-input")).toHaveValue(9);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      screen.queryByTestId("maker-ref-price-input"),
    ).not.toBeInTheDocument();
  });

  it("names the unpriced ingredients and the way to price them", () => {
    breakdown = { ...breakdown!, missing_cost_lines: ["tpl-oats"] };
    renderTab();

    expect(screen.getByTestId("maker-cost-missing-prices")).toHaveTextContent(
      "Oats",
    );
  });
});
