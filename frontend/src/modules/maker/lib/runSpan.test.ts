import { describe, expect, it } from "vitest";
import { runSpan } from "./runSpan";
import type { ProductionOrder } from "@/modules/maker/types/maker";

const started = (steps: object[]) =>
  ({
    started_on: "2026-12-04",
    production_date: "2026-12-04",
    steps,
  }) as unknown as ProductionOrder;

const DAY = 24 * 60;

describe("runSpan", () => {
  it("runs from the start through the waits of the steps still ahead", () => {
    const bacon = started([
      { text: "Rub", minutes: "20", wait_minutes: null, done_on: "2026-12-04" },
      {
        text: "Cure",
        minutes: "10",
        wait_minutes: String(10 * DAY),
        done_on: null,
      },
      { text: "Smoke", minutes: "45", wait_minutes: "360", done_on: null },
    ]);

    expect(runSpan(bacon, "2026-12-05")).toEqual({
      start: "2026-12-04",
      end: "2026-12-14",
      waitsUntil: "2026-12-14",
    });
  });

  it("counts a ticked-off step's wait from the day it was done", () => {
    const bacon = started([
      {
        text: "Cure",
        minutes: null,
        wait_minutes: String(10 * DAY),
        done_on: "2026-12-06",
      },
    ]);

    expect(runSpan(bacon, "2026-12-07").end).toBe("2026-12-16");
  });

  it("lasts until today when its steps say nothing about time", () => {
    expect(runSpan(started([]), "2026-12-09")).toEqual({
      start: "2026-12-04",
      end: "2026-12-09",
      waitsUntil: null,
    });
  });
});
