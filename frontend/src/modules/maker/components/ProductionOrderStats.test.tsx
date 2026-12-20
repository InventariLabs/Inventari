import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, it, expect, vi } from "vitest";
import { ProductionOrderStats } from "./ProductionOrderStats";
import { signInWith, signOut } from "@/test/auth";
import { withLanguage } from "@/test/mocks/i18n";
import { productionOrder, productionOrderLine } from "@/test/factories/maker";
import type {
  ProductionOrder,
  ProductionOrderLine,
} from "@/modules/maker/types/maker";

// The result's name follows the organization's setting; these screens read
// it through the settings hook, which needs the module and query providers.
vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useMakerSettings: () => ({ data: { reference_direction: "SAVINGS" } }),
}));

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

afterEach(() => {
  signOut();
});

/**
 * Nothing rendered this component before, so extracting the six copy-pasted
 * `Card` blocks into a local `StatTile` had no safety net. These pin what the
 * tiles actually put on screen — including the two conditional branches
 * (overproduced vs scrap) that a props mix-up would silently swap.
 */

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

describe("ProductionOrderStats", () => {
  it("renders the always-visible tiles", () => {
    render(<ProductionOrderStats order={baseOrder} />);
    // A draft's total cost is empty until the order closes — the tile says
    // so instead of a bare "Total cost" over an em dash.
    expect(screen.getByText("Total cost after closing")).toBeInTheDocument();
    expect(screen.getByText("Created")).toBeInTheDocument();
    expect(screen.getByText("Production date")).toBeInTheDocument();
  });

  it("names the batch the run put its output into, beside its day", () => {
    render(<ProductionOrderStats order={order({ output_lot_name: "B-01" })} />);
    expect(screen.getByText("Output batch: B-01")).toBeInTheDocument();
  });

  it("calls the closed figure a total cost", () => {
    render(<ProductionOrderStats order={order({ status: "COMPLETED" })} />);
    expect(screen.getByText("Total cost")).toBeInTheDocument();
  });

  it("does not promise a cancelled order a closing it will never have", () => {
    // "After closing" on a cancelled order promised a closing that cannot
    // come: the tile waited forever for a number no run would write.
    // DOCUMENTS the r2 rule — dev's tile always said "Total cost", so the
    // assertions hold there too; the discriminating state was the r1
    // branch, where a cancelled order read "Total cost after closing".
    render(<ProductionOrderStats order={order({ status: "CANCELLED" })} />);
    expect(screen.getByText("Total cost")).toBeInTheDocument();
    expect(
      screen.queryByText("Total cost after closing"),
    ).not.toBeInTheDocument();
  });

  it("renders an em dash when there is no production date", () => {
    render(<ProductionOrderStats order={order({ production_date: null })} />);
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("hides the completion tiles until the order is completed", () => {
    render(<ProductionOrderStats order={baseOrder} />);
    expect(screen.queryByText("Actual output")).not.toBeInTheDocument();
  });

  it("shows actual output with the planned quantity as a note", () => {
    render(
      <ProductionOrderStats
        order={order({ status: "COMPLETED", actual_qty: "9" })}
      />,
    );
    expect(screen.getByText("Actual output")).toBeInTheDocument();
    expect(screen.getByText("9")).toBeInTheDocument();
    expect(screen.getByText("planned: 10")).toBeInTheDocument();
  });

  it("shows the overproduced tile, not scrap, when overproduced", () => {
    render(
      <ProductionOrderStats
        order={order({
          status: "COMPLETED",
          actual_qty: "12",
          overproduced: true,
          scrap_qty: "2",
        })}
      />,
    );
    expect(screen.getByText("Overproduced")).toBeInTheDocument();
    expect(screen.getByText("+2")).toBeInTheDocument();
    expect(screen.queryByText("Below the plan")).not.toBeInTheDocument();
  });

  it("says in plain words what came out below the plan", () => {
    render(
      <ProductionOrderStats
        order={order({
          status: "COMPLETED",
          actual_qty: "8",
          overproduced: false,
          scrap_qty: "2",
        })}
      />,
    );
    const tile = screen.getByText("Below the plan").closest("div.p-4");
    expect(tile?.innerHTML).not.toContain("amber");
    expect(screen.queryByText("Overproduced")).not.toBeInTheDocument();
  });

  describe("a weighed run's processing loss", () => {
    const weighed = (expected: boolean) =>
      order({
        status: "COMPLETED",
        actual_qty: "3.1",
        overproduced: false,
        scrap_qty: "0.9",
        output_uom_symbol: "kg",
        processing_loss: {
          weight_in_g: "4072.40",
          weight_out_g: "3100.00",
          lost_g: "972.00",
          percent: expected ? "23.9" : "38.6",
          expected_percent: "25.00",
          expected,
        },
      });

    it("says it beside the expected loss, without a warning inside the range", () => {
      render(<ProductionOrderStats order={weighed(true)} />);

      expect(screen.getByText("Processing loss")).toBeInTheDocument();
      expect(screen.getByText("23.9%")).not.toHaveClass("text-amber-600");
      expect(
        screen.getByText("4.07 kg went in, 3.1 kg came out"),
      ).toBeInTheDocument();
      expect(screen.getByText("Expected: 25%")).toBeInTheDocument();
      // One name for it: no shortfall against the plan beside it.
      expect(screen.queryByText("Below the plan")).not.toBeInTheDocument();
    });

    it("says a gain where the batch came out heavier than what went in", () => {
      const heavier = weighed(true);
      render(
        <ProductionOrderStats
          order={{
            ...heavier,
            processing_loss: {
              weight_in_g: "5.00",
              weight_out_g: "100.00",
              lost_g: "-95.00",
              percent: "-1900.0",
              expected_percent: "25.00",
              expected: true,
            },
          }}
        />,
      );

      expect(screen.getByText("Weight gain")).toBeInTheDocument();
      expect(screen.getByText("1,900%")).toBeInTheDocument();
      expect(
        screen.getByText("A loss of 25% was expected"),
      ).toBeInTheDocument();
      expect(screen.queryByText("Processing loss")).not.toBeInTheDocument();
    });

    it("turns amber only past the expected range", () => {
      render(<ProductionOrderStats order={weighed(false)} />);

      expect(screen.getByText("38.6%").closest("div")).toHaveClass(
        "text-amber-600",
      );
      expect(
        screen.getByText("More than the expected 25%"),
      ).toBeInTheDocument();
    });
  });

  it("lays the base and completed metric tiles in one grid", () => {
    render(
      <ProductionOrderStats
        order={order({
          status: "COMPLETED",
          actual_qty: "10",
          estimated_total_cost: "48.20",
          result_per_unit: "1.50",
          scrap_qty: "2",
        })}
      />,
    );

    const labels = [
      "Total cost",
      "Estimated at completion",
      "Created",
      "Production date",
      "Actual output",
      "Savings vs shop price",
      "Below the plan",
    ];
    const grids = new Set(
      labels.map(
        (label) => screen.getByText(label).closest("div.p-4")?.parentElement,
      ),
    );
    expect(grids.size).toBe(1);
  });

  it("renders the result tile with its per-unit note", () => {
    render(
      <ProductionOrderStats
        order={order({
          status: "COMPLETED",
          actual_qty: "10",
          result_per_unit: "1.50",
        })}
      />,
    );
    // The result is named as every production screen names it, with the
    // line that says what it is.
    expect(screen.getByText("Savings vs shop price")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Shop price minus the cost to make it (PLN 1.50 per unit)",
      ),
    ).toBeInTheDocument();
  });

  // The preview of the same run says "on each kg"; the finished run named
  // no unit at all.
  it("names the output unit in the per-unit result", () => {
    render(
      <ProductionOrderStats
        order={order({
          status: "COMPLETED",
          actual_qty: "10",
          result_per_unit: "10.05",
          output_uom_symbol: "kg",
        })}
      />,
    );
    expect(screen.getByText(/PLN 10\.05 per kg\)/)).toBeInTheDocument();
  });

  it("names a counted unit in the reader's word, not the record's symbol", async () => {
    // "kg" reads the same everywhere; "pcs" inside a Polish sentence did not.
    await withLanguage("pl", () => {
      render(
        <ProductionOrderStats
          order={order({
            status: "COMPLETED",
            actual_qty: "2",
            result_per_unit: "45.68",
            output_uom_symbol: "pcs",
          })}
        />,
      );
      expect(screen.getByText(/za szt\.\)/)).toBeInTheDocument();
      expect(screen.queryByText(/za pcs/)).not.toBeInTheDocument();
    });
  });

  it("keeps a gram run's result per unit below a grosz", () => {
    // 0.0093 a gram of margin is a real result; the currency's two places
    // read it as 0.01, forty-two grosze too much across the 675 g batch.
    render(
      <ProductionOrderStats
        order={order({
          status: "COMPLETED",
          actual_qty: "675",
          result_per_unit: "0.0093",
          output_uom_symbol: "g",
        })}
      />,
    );
    expect(screen.getByText(/PLN 0\.0093 per g\)/)).toBeInTheDocument();
    expect(screen.queryByText(/PLN 0\.01 per g\)/)).toBeNull();
  });

  it("writes actual and planned output with the translated unit, once", async () => {
    // The tile printed the raw symbol ("12 pcs") next to a dialog saying
    // "12 szt." on the same page — the unit must come from the same
    // translator the rest of the module asks.
    await withLanguage("pl", () => {
      render(
        <ProductionOrderStats
          order={order({
            status: "COMPLETED",
            actual_qty: "12.000",
            planned_qty: "10.000",
            output_uom_symbol: "pcs",
          })}
        />,
      );

      expect(screen.getByText("12 szt.")).toBeInTheDocument();
      expect(screen.getByText("planowano: 10 szt.")).toBeInTheDocument();
      expect(screen.queryByText(/12\s+pcs/)).not.toBeInTheDocument();
    });
  });

  it("groups thousands like every other screen: 10000 reads as 10 000", async () => {
    // The preview header and this tile agree on the same number: quantities
    // group thousands everywhere, this tile included.
    await withLanguage("pl", () => {
      render(
        <ProductionOrderStats
          order={order({
            status: "COMPLETED",
            actual_qty: "12000",
            planned_qty: "10000",
            output_uom_symbol: "kg",
          })}
        />,
      );

      expect(screen.getByText("12 000 kg")).toBeInTheDocument();
      expect(screen.getByText("planowano: 10 000 kg")).toBeInTheDocument();
      expect(screen.queryByText(/12000|10000/)).not.toBeInTheDocument();
    });
  });

  it("prints the overproduction delta with its unit and the localized number", async () => {
    // The overproduction delta carries its unit and the localized number, as
    // every quantity does.
    await withLanguage("pl", () => {
      render(
        <ProductionOrderStats
          order={order({
            status: "COMPLETED",
            actual_qty: "12",
            planned_qty: "10",
            overproduced: true,
            scrap_qty: "2",
            output_uom_symbol: "pcs",
          })}
        />,
      );

      expect(screen.getByText("+2 szt.")).toBeInTheDocument();
      expect(screen.queryByText("+2")).not.toBeInTheDocument();
    });
  });

  it("prints scrap with its unit", async () => {
    await withLanguage("pl", () => {
      render(
        <ProductionOrderStats
          order={order({
            status: "COMPLETED",
            actual_qty: "8",
            overproduced: false,
            scrap_qty: "2.000",
            output_uom_symbol: "pcs",
          })}
        />,
      );

      expect(screen.getByText("2 szt.")).toBeInTheDocument();
      expect(screen.queryByText("2.000")).not.toBeInTheDocument();
    });
  });

  describe("a closed run's cost", () => {
    const closed = (lines: Partial<ProductionOrderLine>[]) =>
      order({
        status: "COMPLETED",
        total_cost: "108.00",
        unit_cost: "18.00",
        actual_qty: "6",
        output_uom_symbol: "pcs",
        lines: lines.map((line) => productionOrderLine(line)),
      });
    const priced = {
      child_template_name: "Flour",
      unit_cost_snapshot: "18",
      cost_source: "fifo",
    };
    const unpriced = {
      child_template_name: "Olive Oil",
      unit_cost_snapshot: null,
      cost_source: "none",
    };

    it("names the ingredient the total leaves out", () => {
      render(<ProductionOrderStats order={closed([priced, unpriced])} />);
      const note = screen.getByText(/missing from this total/i);
      expect(note).toHaveTextContent("1 ingredient");
      expect(note).toHaveTextContent("Olive Oil");
    });

    it("keeps a total built from fixed costs when every ingredient is unpriced", () => {
      render(
        <ProductionOrderStats
          order={order({
            status: "COMPLETED",
            total_cost: "60.00",
            unit_cost: "10.00",
            actual_qty: "6",
            output_uom_symbol: "pcs",
            lines: [productionOrderLine(unpriced)],
          })}
        />,
      );
      expect(screen.getByText(/60\.00/)).toBeInTheDocument();
      expect(screen.getByText(/missing from this total/i)).toBeInTheDocument();
    });

    it("shows no per-unit figure while every ingredient is unpriced", () => {
      render(
        <ProductionOrderStats
          order={{
            ...closed([unpriced]),
            total_cost: "0.00",
            unit_cost: "0.00",
            output_uom_symbol: "pcs",
          }}
        />,
      );
      const line = screen.getByText(/per (pcs|unit|piece)/i);
      expect(line).toHaveTextContent("— per");
      expect(line).not.toHaveTextContent("0.00");
    });

    it("states no cost per unit on a run in progress, and offers no price that cannot reach its already-costed lines", () => {
      signInWith(["maker:read", "maker:manage"]);
      render(
        <MemoryRouter>
          <ProductionOrderStats
            order={{
              ...closed([priced, unpriced]),
              status: "IN_PROGRESS",
              material_cost: "108.00",
              recipe_id: "recipe-1",
              output_uom_symbol: "kg",
            }}
          />
        </MemoryRouter>,
      );

      const line = screen.getByText(/per kg/);
      expect(line).toHaveTextContent("— per kg");
      expect(line).not.toHaveTextContent("18.00");
      expect(
        screen.queryByTestId("maker-run-add-prices"),
      ).not.toBeInTheDocument();
    });

    it("says a closed run's unpriced cost stays unknown instead of offering a price that cannot reach it", () => {
      signInWith(["maker:read", "maker:manage"]);
      render(
        <MemoryRouter>
          <ProductionOrderStats
            order={{
              ...closed([priced, unpriced]),
              recipe_id: "recipe-1",
              output_uom_symbol: "kg",
            }}
          />
        </MemoryRouter>,
      );

      expect(
        screen.queryByTestId("maker-run-add-prices"),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(/The batch is closed, so its cost stays unknown\./),
      ).toBeInTheDocument();
    });

    it.each(["COMPLETED", "CANCELLED", "REVERSED"])(
      "keeps a %s run's unpriced cost stated as unknown, with no way to fill it in",
      (status) => {
        signInWith(["maker:read", "maker:manage"]);
        render(
          <MemoryRouter>
            <ProductionOrderStats
              order={{
                ...closed([priced, unpriced]),
                status,
                recipe_id: "recipe-1",
                output_uom_symbol: "kg",
              }}
            />
          </MemoryRouter>,
        );

        expect(
          screen.queryByTestId("maker-run-add-prices"),
        ).not.toBeInTheDocument();
        expect(
          screen.getByText(/The batch is closed, so its cost stays unknown\./),
        ).toBeInTheDocument();
      },
    );

    it.each([
      ["a read-only account", ["maker:read"]],
      [
        "an account that runs production but may not change the formula",
        ["maker:read", "maker:write"],
      ],
    ])("does not offer a price to %s", (_case, permissions) => {
      signInWith(permissions);
      render(
        <MemoryRouter>
          <ProductionOrderStats
            order={{
              ...closed([priced, unpriced]),
              status: "IN_PROGRESS",
              material_cost: "108.00",
              recipe_id: "recipe-1",
              output_uom_symbol: "kg",
            }}
          />
        </MemoryRouter>,
      );

      expect(
        screen.queryByTestId("maker-run-add-prices"),
      ).not.toBeInTheDocument();
    });

    it("does not claim the preview estimated the missing cost", () => {
      render(<ProductionOrderStats order={closed([priced, unpriced])} />);
      expect(
        screen.getByText(/missing from this total/i),
      ).not.toHaveTextContent(/estimated it/i);
    });

    it("says nothing about a gap when every line carried a cost", () => {
      render(<ProductionOrderStats order={closed([priced])} />);
      expect(screen.queryByText(/missing from this total/i)).toBeNull();
    });

    it("states the cost per unit the run's output is counted in", () => {
      render(
        <ProductionOrderStats
          order={{ ...closed([priced]), output_uom_symbol: "kg" }}
        />,
      );
      const line = screen.getByText(/PLN 18\.00 per/);
      expect(line).toHaveTextContent("PLN 18.00 per kg");
      expect(line).not.toHaveTextContent(/produced/i);
    });

    it("keeps a gram-counted run's unit cost below a grosz", () => {
      // The run's total over its 675 g output is 0.007 a gram: two currency
      // places read that as 0.01, a price 43 % above the one it was costed at.
      render(
        <ProductionOrderStats
          order={{
            ...closed([priced]),
            unit_cost: "0.007",
            actual_qty: "675",
            output_uom_symbol: "g",
          }}
        />,
      );
      const line = screen.getByText(/per g/);
      expect(line).toHaveTextContent("PLN 0.007 per g");
      expect(line).not.toHaveTextContent("PLN 0.01");
    });
  });
});

describe("ProductionOrderStats — the estimate beside the actual", () => {
  it("shows what the formula predicted when the run closed", () => {
    render(
      <ProductionOrderStats
        order={order({
          status: "COMPLETED",
          actual_qty: "10",
          total_cost: "50.00",
          estimated_total_cost: "48.20",
        })}
      />,
    );
    expect(screen.getByText("Estimated at completion")).toBeInTheDocument();
    expect(screen.getByText("PLN 48.20")).toBeInTheDocument();
    expect(
      screen.getByText("Actual cost: PLN 1.80 above the estimate"),
    ).toBeInTheDocument();
  });

  it("subtracts the two totals the tile and the page show", () => {
    // 11.18 beside 10.24 is 0.94, not a third rounding of the lines.
    render(
      <ProductionOrderStats
        order={order({
          status: "COMPLETED",
          actual_qty: "11",
          total_cost: "11.18",
          estimated_total_cost: "10.24",
        })}
      />,
    );
    expect(
      screen.getByText("Actual cost: PLN 0.94 above the estimate"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/PLN 0\.93 above/)).not.toBeInTheDocument();
  });

  it("says a run that cost less than its estimate came in below it", () => {
    render(
      <ProductionOrderStats
        order={order({
          status: "COMPLETED",
          actual_qty: "10",
          total_cost: "47.00",
          estimated_total_cost: "48.00",
        })}
      />,
    );
    expect(
      screen.getByText("Actual cost: PLN 1.00 below the estimate"),
    ).toBeInTheDocument();
  });

  it("reads the gap from the totals the page shows, so they subtract", () => {
    // The run closed at 141.50 and was estimated at 142.98: the difference
    // beside those two figures is 1.48, not a third rounding of the lines.
    render(
      <ProductionOrderStats
        order={productionOrder({
          status: "COMPLETED",
          actual_qty: "3",
          total_cost: "141.50",
          estimated_total_cost: "142.98",
          lines: [
            productionOrderLine({
              id: "line-pork",
              child_template_id: "tpl-pork",
              child_template_name: "Pork",
              consumed_qty: "3",
              unit_cost_snapshot: "47.168",
              estimated_qty: "3",
              estimated_unit_cost_snapshot: "47.658667",
            }),
          ],
        })}
      />,
    );
    expect(
      screen.getByText("Actual cost: PLN 1.48 below the estimate"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Actual cost: PLN 1.47 below the estimate"),
    ).not.toBeInTheDocument();
  });

  it("does not round a few grams of quantity variance into another grosz", () => {
    // Cinnamon was planned at 0.0500 kg and 0.0525 kg was drawn — 2.5 g.
    // At 22.80 that is 5.7 grosz, so the run is 0.06 over its estimate; the
    // difference rounded to 0.003 kg first made the tile say 0.07.
    render(
      <ProductionOrderStats
        order={productionOrder({
          status: "COMPLETED",
          actual_qty: "1",
          total_cost: "1.20",
          estimated_total_cost: "1.14",
          lines: [
            productionOrderLine({
              id: "line-cinnamon",
              child_template_id: "tpl-cinnamon",
              child_template_name: "Cinnamon",
              consumed_qty: "0.0525",
              unit_cost_snapshot: "22.80",
              estimated_qty: "0.0500",
              estimated_unit_cost_snapshot: "22.80",
            }),
          ],
        })}
      />,
    );
    expect(
      screen.getByText("Actual cost: PLN 0.06 above the estimate"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Actual cost: PLN 0.07 above the estimate"),
    ).not.toBeInTheDocument();
  });

  it("says so when the run cost what it was estimated at", () => {
    render(
      <ProductionOrderStats
        order={order({
          status: "COMPLETED",
          actual_qty: "10",
          total_cost: "48.00",
          estimated_total_cost: "48.00",
        })}
      />,
    );
    expect(
      screen.getByText("Actual cost matches the estimate"),
    ).toBeInTheDocument();
  });

  it.each([
    ["nothing it took had a recorded cost", "0.00", [null, null]],
    ["part of what it took had no recorded cost", "40.00", ["4.00", null]],
  ])("says nothing of a difference when %s", (_case, total, rates) => {
    // The total is then missing what those lines cost, so any gap to the
    // estimate is not a saving.
    render(
      <ProductionOrderStats
        order={productionOrder({
          status: "COMPLETED",
          actual_qty: "10",
          total_cost: total,
          estimated_total_cost: "78.42",
          lines: rates.map((rate, index) =>
            productionOrderLine({
              id: `line-${index}`,
              child_template_id: `t${index}`,
              child_template_name: `Ingredient ${index}`,
              consumed_qty: "10",
              unit_cost_snapshot: rate,
            }),
          ),
        })}
      />,
    );
    expect(screen.getByText("PLN 78.42")).toBeInTheDocument();
    expect(screen.queryByText(/Actual cost/)).not.toBeInTheDocument();
  });

  it("shows no estimate on a run that closed before one was kept", () => {
    render(
      <ProductionOrderStats
        order={order({ status: "COMPLETED", actual_qty: "10" })}
      />,
    );
    expect(
      screen.queryByText("Estimated at completion"),
    ).not.toBeInTheDocument();
  });

  it("states an estimate built from no priced ingredient as unknown, and names it", () => {
    render(
      <ProductionOrderStats
        order={productionOrder({
          status: "COMPLETED",
          actual_qty: "10",
          total_cost: "0.00",
          estimated_total_cost: "0.00",
          lines: [
            productionOrderLine({
              id: "line-1",
              child_template_id: "tpl-plums",
              child_template_name: "Damson plums",
              consumed_qty: "10",
              unit_cost_snapshot: null,
            }),
          ],
        })}
      />,
    );

    // The estimate tile and the total tile both say "—"; zero would read as
    // a measured cost, and this run never knew one.
    expect(screen.queryByText(/0\.00/)).toBeNull();
    expect(screen.getByText("No price yet: Damson plums")).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(2);
  });

  it("keeps a zero estimate that every ingredient priced", () => {
    render(
      <ProductionOrderStats
        order={productionOrder({
          status: "COMPLETED",
          actual_qty: "10",
          total_cost: "0.00",
          estimated_total_cost: "0.00",
          lines: [
            productionOrderLine({
              id: "line-1",
              child_template_id: "tpl-water",
              child_template_name: "Water",
              consumed_qty: "10",
              unit_cost_snapshot: "0",
              estimated_qty: "10",
              estimated_unit_cost_snapshot: "0",
            }),
          ],
        })}
      />,
    );

    expect(screen.queryByText("No price yet: Water")).toBeNull();
    expect(screen.getByText("Estimated at completion")).toBeInTheDocument();
  });

  it("keeps the formula's own rate when the stock it took had none", () => {
    render(
      <ProductionOrderStats
        order={productionOrder({
          status: "COMPLETED",
          actual_qty: "5",
          total_cost: "0.00",
          estimated_total_cost: "15.00",
          lines: [
            productionOrderLine({
              id: "line-plums",
              child_template_id: "tpl-plums",
              child_template_name: "Damson plums",
              consumed_qty: "5",
              unit_cost_snapshot: null,
              estimated_qty: "5",
              estimated_unit_cost_snapshot: "3",
            }),
          ],
        })}
      />,
    );

    // The stock carried no cost, but the formula priced the plums at 3.00:
    // the estimate is a measurement, so it is not missing that ingredient.
    const estimate = screen
      .getByText("Estimated at completion")
      .closest("div.p-4")!;
    expect(estimate).toHaveTextContent("PLN 15.00");
    expect(estimate).not.toHaveTextContent("—");
    expect(screen.queryByText("No price yet: Damson plums")).toBeNull();
  });

  it("states the estimate unknown when the formula gave an ingredient no rate", () => {
    render(
      <ProductionOrderStats
        order={productionOrder({
          status: "COMPLETED",
          actual_qty: "5",
          total_cost: "10.00",
          estimated_total_cost: "0.00",
          lines: [
            productionOrderLine({
              id: "line-plums",
              child_template_id: "tpl-plums",
              child_template_name: "Damson plums",
              consumed_qty: "5",
              unit_cost_snapshot: "2",
              estimated_qty: "5",
              estimated_unit_cost_snapshot: null,
            }),
          ],
        })}
      />,
    );

    // The draw cost 10.00, but the estimate never had a rate for it: zero
    // would read as a guess, and a difference as an overspend.
    const estimate = screen
      .getByText("Estimated at completion")
      .closest<HTMLElement>("div.p-4")!;
    expect(within(estimate).getByText("—")).toBeInTheDocument();
    expect(screen.getByText("No price yet: Damson plums")).toBeInTheDocument();
    expect(screen.queryByText(/Actual cost/)).toBeNull();
  });
});

describe("ProductionOrderStats — cost whose output left the shelf", () => {
  const lines = [
    productionOrderLine({
      child_template_name: "Grapes",
      unit_cost_snapshot: "3.00",
    }),
  ];

  it("says which part of the cost could not go on the shelf", () => {
    render(
      <ProductionOrderStats
        order={order({
          status: "COMPLETED",
          actual_qty: "2",
          total_cost: "7.00",
          lines,
          unshelved_cost: "0.50",
        })}
      />,
    );
    expect(
      screen.getByText(/PLN 0\.50 of this batch's cost is not in stock/),
    ).toBeInTheDocument();
  });

  it("says what output gone before the close took above a cost the finish lowered", () => {
    render(
      <ProductionOrderStats
        order={order({
          status: "COMPLETED",
          actual_qty: "8",
          total_cost: "0.00",
          lines,
          unshelved_cost: "-2.52",
        })}
      />,
    );
    expect(
      screen.getByText(/left at PLN 2\.52 more than the batch came to cost/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/not in stock/)).not.toBeInTheDocument();
  });

  it("says nothing when all of the cost is on the shelf", () => {
    render(
      <ProductionOrderStats
        order={order({
          status: "COMPLETED",
          actual_qty: "2",
          total_cost: "7.00",
          lines,
          unshelved_cost: "0.00",
        })}
      />,
    );
    expect(screen.queryByText(/not in stock/)).not.toBeInTheDocument();
  });
});
