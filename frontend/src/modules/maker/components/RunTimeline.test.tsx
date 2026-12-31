import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { RunTimeline } from "./RunTimeline";
import { productionOrder, productionOrderLine } from "@/test/factories/maker";
import type { ProductionOrder } from "@/modules/maker/types/maker";

const bacon = (over: Partial<ProductionOrder> = {}) =>
  productionOrder({
    status: "COMPLETED",
    started_on: "2020-12-30",
    production_date: "2021-01-07",
    actual_qty: "4.05",
    output_uom_symbol: "kg",
    lines: [productionOrderLine()],
    steps: [
      {
        text: "Cure in the fridge",
        minutes: null,
        wait_minutes: "10080",
        done_on: "2020-12-30",
      },
      { text: "Smoke", minutes: "240", done_on: "2021-01-06" },
    ],
    ...over,
  });

const entries = () =>
  within(screen.getByTestId("maker-run-timeline"))
    .getAllByRole("listitem")
    .map((item) => item.textContent);

describe("how a finished run was made", () => {
  it("runs from what went in, through the steps, to what came out", () => {
    render(<RunTimeline order={bacon()} outputKind="weight" isPhone={false} />);

    const [start, cure, smoke, finish] = entries();
    expect(start).toContain("Weigh the ingredients");
    expect(start).toContain("Dec 30, 2020");
    // As long as the recipe says, so the recipe is not repeated.
    expect(cure).toContain("Cure in the fridge");
    expect(cure).toContain("7 days");
    expect(cure).not.toContain("recipe");
    expect(smoke).toContain("1 day, recipe: 4 h");
    expect(finish).toContain("Weigh what came out");
    expect(finish).toContain("4.05 kg came out");
    expect(finish).toContain("Jan 7, 2021");
  });

  it("shows a run made in one go with only what it has", () => {
    render(
      <RunTimeline
        order={bacon({ started_on: null, steps: [] })}
        outputKind="count"
        isPhone={false}
      />,
    );

    const [start, finish, ...rest] = entries();
    expect(start).toContain("Jan 7, 2021");
    expect(finish).toContain("Count what came out");
    expect(rest).toEqual([]);
  });

  it("says which step nobody ticked, and times nothing across it", () => {
    render(
      <RunTimeline
        order={bacon({
          status: "CANCELLED",
          production_date: null,
          actual_qty: null,
          steps: [
            {
              text: "Cure in the fridge",
              wait_minutes: "10080",
              done_on: "2020-12-30",
            },
            { text: "Smoke", minutes: "240", done_on: null },
          ],
        })}
        outputKind="weight"
        isPhone={false}
      />,
    );

    const [, cure, smoke, ...rest] = entries();
    expect(cure).not.toContain("7 days");
    expect(smoke).toContain("not ticked");
    // A cancelled run made nothing, so it has no finish.
    expect(rest).toEqual([]);
  });

  it("draws nothing for a run that holds neither steps nor ingredients", () => {
    render(
      <RunTimeline
        order={productionOrder({ status: "CANCELLED" })}
        outputKind="weight"
        isPhone={false}
      />,
    );

    expect(screen.queryByTestId("maker-run-timeline")).toBeNull();
  });
});
