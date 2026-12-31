// @vitest-environment node
/**
 * A ceiling that rises has to bring its own measurement. These specs pin the
 * two halves: the comparison the gate makes, and its refusal to pass when the
 * base it judges against cannot be read.
 */
import { describe, expect, it } from "vitest";

import { raisedWithoutMeasurement } from "./check-phone-budget-raise.mjs";
import { makeRepo, runGate } from "./gate-fixture.mjs";

// Dates relative to the clock: the comparison is about one measurement
// preceding another, not about a day on the calendar.
const daysAgo = (days) => {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() - days);
  return day.toISOString().slice(0, 10);
};
const old = daysAgo(51);
const fresh = daysAgo(0);
const screen = (jsKiB, measured) => ({
  chunks: ["ItemsPage"],
  budget: { jsKiB, loadMs: 7500 },
  measured,
});
const measured = (date) => ({ loadMs: 5525, wireKiB: 571.7, runs: 3, date });

describe("raisedWithoutMeasurement", () => {
  it("accepts a raised ceiling with a measurement beside it", () => {
    const before = { screens: { products: screen(695, measured(old)) } };
    const after = {
      screens: {
        products: {
          ...screen(700, measured(fresh)),
        },
      },
    };

    expect(raisedWithoutMeasurement(before, after)).toEqual([]);
  });

  it("refuses a raised ceiling whose measured block is still the base's", () => {
    const before = { screens: { products: screen(695, measured(old)) } };
    const after = { screens: { products: screen(700, measured(old)) } };

    const [problem] = raisedWithoutMeasurement(before, after);

    expect(problem).toContain("products");
    expect(problem).toContain("695 → 700");
    expect(problem).toContain(`still says ${old}`);
  });

  it("refuses a raise whose measurement is older than the base's", () => {
    const before = { screens: { products: screen(695, measured(fresh)) } };
    const after = {
      screens: { products: screen(700, measured(old)) },
    };

    expect(raisedWithoutMeasurement(before, after)).toHaveLength(1);
  });

  it("lets a ceiling fall without a new measurement", () => {
    const before = { screens: { products: screen(695, measured(old)) } };
    const after = { screens: { products: screen(545, measured(old)) } };

    expect(raisedWithoutMeasurement(before, after)).toEqual([]);
  });

  it("leaves an unchanged ceiling alone", () => {
    const before = { screens: { products: screen(695, measured(old)) } };
    const after = { screens: { products: screen(695, measured(old)) } };

    expect(raisedWithoutMeasurement(before, after)).toEqual([]);
  });

  it("asks a screen new to the file for its own measurement", () => {
    const before = { screens: {} };
    const bare = { screens: { products: screen(500, undefined) } };

    expect(raisedWithoutMeasurement(before, bare)).toHaveLength(1);
    expect(
      raisedWithoutMeasurement(before, {
        screens: { products: screen(500, measured(fresh)) },
      }),
    ).toEqual([]);
  });
});

describe("check-phone-budget-raise", () => {
  it("exits 2, not green, when there is no git history to judge against", () => {
    const repo = makeRepo();
    repo.write({
      "frontend/scripts/phone-budget.json": {
        screens: { products: screen(695, measured(old)) },
      },
    });

    const { status, stderr } = runGate(repo, "check-phone-budget-raise.mjs", {
      args: ["--base", "origin/dev"],
    });
    repo.cleanup();

    expect(status).toBe(2);
    expect(stderr).toContain("cannot read");
  });
});
