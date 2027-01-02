import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { RunResult } from "./RunResult";
import { productionOrder, productionOrderLine } from "@/test/factories/maker";
import type { ProductionOrder } from "@/modules/maker/types/maker";

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

const bacon = (over: Partial<ProductionOrder> = {}) =>
  productionOrder({
    status: "COMPLETED",
    recipe_id: "recipe-1",
    planned_qty: "4.23",
    actual_qty: "4.05",
    output_uom_symbol: "kg",
    unit_cost: "26.39",
    total_cost: "106.86",
    estimated_total_cost: "106.77",
    processing_loss: {
      weight_in_g: "4810",
      weight_out_g: "4050",
      lost_g: "760",
      percent: "15.8",
      expected_percent: "12.00",
      expected: true,
    },
    lines: [
      productionOrderLine({
        unit_cost_snapshot: "22",
        estimated_unit_cost_snapshot: "22",
        estimated_qty: "4.7",
      }),
    ],
    ...over,
  });

const strip = () => screen.getByTestId("maker-run-result");

describe("a finished run against its recipe", () => {
  it("says what came out, the loss and the unit cost, each beside the recipe", () => {
    render(<RunResult order={bacon()} measured isPhone={false} />);

    expect(strip()).toHaveTextContent("Came out4.05 kgrecipe: 4.23 kg");
    expect(strip()).toHaveTextContent("Lost15.8%recipe: 12%");
    expect(strip()).toHaveTextContent(
      "A kilogram costPLN 26.39recipe: PLN 25.24",
    );
  });

  it("draws the weights and says them in a sentence", () => {
    render(<RunResult order={bacon()} measured isPhone={false} />);

    expect(
      screen.getByText(
        "4.81 kg went in, 4.05 kg came out, the recipe expected 4.23 kg.",
      ),
    ).toHaveClass("sr-only");
    expect(screen.getByTestId("maker-run-weight-out").style.width).toMatch(
      /^84\.19/,
    );
    expect(screen.getByTestId("maker-run-weight-expected").style.left).toMatch(
      /^88/,
    );
  });

  it("colours a loss only past the range the recipe allows", () => {
    const { rerender } = render(
      <RunResult order={bacon()} measured isPhone={false} />,
    );
    expect(screen.getByText("15.8%")).not.toHaveClass("text-on-warning");

    rerender(
      <RunResult
        order={bacon({
          processing_loss: {
            ...bacon().processing_loss!,
            expected: false,
          },
        })}
        measured
        isPhone={false}
      />,
    );
    expect(screen.getByText("15.8%")).toHaveClass("text-on-warning");
  });

  it.each([false, true])(
    "names what the gain does not count (phone: %s)",
    (isPhone) => {
      render(
        <RunResult
          order={bacon({
            processing_loss: {
              ...bacon().processing_loss!,
              weight_in_g: "2000",
              weight_out_g: "3800",
              percent: "-90.0",
            },
            unweighed_ingredients: ["Water"],
          })}
          measured
          isPhone={isPhone}
        />,
      );

      expect(strip()).toHaveTextContent("90%");
      expect(strip()).toHaveTextContent(
        "Without weight, so not counted: Water.",
      );
    },
  );

  it("calls an output heavier than what went in a gain", () => {
    render(
      <RunResult
        order={bacon({
          processing_loss: {
            ...bacon().processing_loss!,
            percent: "-8.0",
          },
        })}
        measured
        isPhone={false}
      />,
    );

    expect(strip()).toHaveTextContent("Gained8%recipe: 12% loss");
  });

  it("has two figures and no bar for an output counted in pieces", () => {
    render(
      <RunResult
        order={bacon({
          actual_qty: "11",
          planned_qty: "12",
          output_uom_symbol: "pcs",
        })}
        measured={false}
        isPhone={false}
      />,
    );

    expect(screen.queryByText("Lost")).toBeNull();
    expect(screen.queryByTestId("maker-run-weight-bar")).toBeNull();
    // The batch was planned at twelve; the recipe makes one at a time.
    expect(strip()).toHaveTextContent(/Came out11 pcs\.?planned: 12 pcs/);
    expect(strip()).toHaveTextContent("A piece cost");
  });

  it("states no cost of one unit while an ingredient has no price", () => {
    render(
      <RunResult
        order={bacon({
          lines: [productionOrderLine({ unit_cost_snapshot: null })],
        })}
        measured
        isPhone={false}
      />,
    );

    expect(strip()).toHaveTextContent("A kilogram cost—");
    expect(strip()).not.toHaveTextContent("26.39");
  });

  it("keeps a gram's cost below a grosz", () => {
    render(
      <RunResult
        order={bacon({
          unit_cost: "0.007",
          output_uom_symbol: "g",
          actual_qty: "675",
          processing_loss: null,
        })}
        measured
        isPhone={false}
      />,
    );

    expect(strip()).toHaveTextContent("PLN 0.007");
  });

  it("puts the loss under the output on a phone", () => {
    render(<RunResult order={bacon()} measured isPhone />);

    expect(strip()).toHaveTextContent("Came out4.05 kg15.8% lost");
    expect(screen.queryByText("Lost")).toBeNull();
    expect(screen.getByTestId("maker-run-weight-bar")).toBeInTheDocument();
  });
});
