// @vitest-environment node
import { describe, expect, it } from "vitest";
import { runSpan } from "./runSpan";
import { productionOrder } from "@/test/factories/maker";
import type { ProductionOrder } from "@/modules/maker/types/maker";

const started = (steps: ProductionOrder["steps"]) =>
  productionOrder({
    started_on: "2025-03-04",
    production_date: "2025-03-04",
    steps,
  });

const DAY = 24 * 60;

describe("runSpan", () => {
  it("runs from the start through the waits of the steps still ahead", () => {
    const bacon = started([
      { text: "Rub", minutes: "20", wait_minutes: null, done_on: "2025-03-04" },
      {
        text: "Cure",
        minutes: "10",
        wait_minutes: String(10 * DAY),
        done_on: null,
      },
      { text: "Smoke", minutes: "45", wait_minutes: "360", done_on: null },
    ]);

    expect(runSpan(bacon, "2025-03-05")).toEqual({
      start: "2025-03-04",
      end: "2025-03-14",
      waitsUntil: "2025-03-14",
    });
  });

  it("counts a ticked-off step's wait from the day it was done", () => {
    const bacon = started([
      {
        text: "Cure",
        minutes: null,
        wait_minutes: String(10 * DAY),
        done_on: "2025-03-06",
      },
    ]);

    expect(runSpan(bacon, "2025-03-07").end).toBe("2025-03-16");
  });

  it("lasts until today when its steps say nothing about time", () => {
    expect(runSpan(started([]), "2025-03-09")).toEqual({
      start: "2025-03-04",
      end: "2025-03-09",
      waitsUntil: null,
    });
  });
});
