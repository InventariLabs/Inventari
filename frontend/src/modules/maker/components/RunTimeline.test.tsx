import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { RunTimeline } from "./RunTimeline";
import { productionOrder, productionOrderLine } from "@/test/factories/maker";
import type { ProductionOrder } from "@/modules/maker/types/maker";

const zone = vi.hoisted(() => ({
  current: "Europe/Warsaw" as string | undefined,
}));

vi.mock("@/hooks/useOrganizationTimezone", () => ({
  useOrganizationTimezone: () => zone.current,
}));

beforeEach(() => {
  zone.current = "Europe/Warsaw";
});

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

  it("names what the weight put in leaves out", () => {
    render(
      <RunTimeline
        order={bacon({
          processing_loss: {
            weight_in_g: "2000",
            weight_out_g: "3800",
            lost_g: "-1800",
            percent: "-90.0",
            expected: true,
          },
          unweighed_ingredients: ["Water"],
        })}
        outputKind="weight"
        isPhone={false}
      />,
    );

    expect(entries()[0]).toContain(
      "went in · Without weight, so not counted: Water.",
    );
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

  describe("with the time a step was ticked", () => {
    /** Two steps ticked at *from* and *to*; the first is four hours long. */
    const smokedThenCooled = (
      from: [day: string, time?: string | null],
      to: [day: string, time?: string | null],
      minutes = "240",
    ) => {
      const ticked = ([done_on, done_time]: typeof from) => ({
        done_on,
        ...(done_time === undefined ? {} : { done_time }),
      });
      render(
        <RunTimeline
          order={bacon({
            steps: [
              { text: "Smoke", minutes, ...ticked(from) },
              { text: "Cool", ...ticked(to) },
            ],
          })}
          outputKind="weight"
          isPhone={false}
        />,
      );
      const [, smoke, cool, finish] = entries();
      return { smoke, cool, finish };
    };

    it("times a step across midnight, beside the recipe", () => {
      const { smoke, cool } = smokedThenCooled(
        ["2021-01-06", "21:40"],
        ["2021-01-07", "02:50:00"],
      );

      expect(smoke).toContain("Jan 6, 2021, 21:40");
      expect(smoke).toContain("5 h, recipe: 4 h");
      expect(cool).toMatch(/Jan 7, 2021, 02:50$/);
    });

    it("leaves the recipe out where both round to the same time", () => {
      const { smoke } = smokedThenCooled(
        ["2021-01-06", "10:00"],
        ["2021-01-06", "14:01"],
      );

      expect(smoke).toContain("4 h");
      expect(smoke).not.toContain("recipe");
    });

    it("counts the hour the clocks went forward", () => {
      const { smoke } = smokedThenCooled(
        ["2021-03-27", "23:00"],
        ["2021-03-28", "05:00"],
      );

      expect(smoke).toContain("5 h, recipe: 4 h");
    });

    it("counts whole days where only one of two steps has a time", () => {
      const { smoke, cool } = smokedThenCooled(
        ["2021-01-06", "21:40"],
        ["2021-01-07", null],
      );

      expect(smoke).toContain("1 day, recipe: 4 h");
      expect(cool).toMatch(/Jan 7, 2021$/);
    });

    it("says the recipe's time the way it says the step's own", () => {
      // A week and twenty minutes, which fills no whole number of days or hours.
      const { smoke } = smokedThenCooled(
        ["2021-01-06"],
        ["2021-01-07"],
        "10100",
      );

      expect(smoke).toContain("1 day, recipe: 7 days");
    });

    it("times nothing where the next step was ticked earlier", () => {
      const { smoke } = smokedThenCooled(
        ["2021-01-07", "14:00"],
        ["2021-01-06", "13:00"],
        "10080",
      );

      expect(smoke).toMatch(/^Smoke.*14:00$/);
      expect(smoke).not.toContain("recipe");
    });
  });

  describe("the time it was finished", () => {
    const finishOf = (over: Partial<ProductionOrder>) => {
      render(
        <RunTimeline order={bacon(over)} outputKind="weight" isPhone={false} />,
      );
      return entries().at(-1);
    };

    it("is read on the organization's clock", () => {
      // The UTC day is still the 6th.
      expect(finishOf({ completed_at: "2021-01-06T23:20:00Z" })).toMatch(
        /Jan 7, 2021, 00:20$/,
      );
    });

    it("is left out for a run closed on another day than it was made", () => {
      expect(finishOf({ completed_at: "2021-01-09T08:00:00Z" })).toMatch(
        /Jan 7, 2021$/,
      );
    });

    it("is left out for a run recorded in one go", () => {
      expect(
        finishOf({ started_on: null, completed_at: "2021-01-07T10:50:00Z" }),
      ).toMatch(/Jan 7, 2021$/);
    });

    it("is left out while the organization's clock is unknown", () => {
      zone.current = undefined;
      expect(finishOf({ completed_at: "2021-01-07T10:50:00Z" })).toMatch(
        /Jan 7, 2021$/,
      );
    });
  });
});
