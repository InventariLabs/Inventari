// @vitest-environment node
import { describe, expect, it } from "vitest";
import { runSchedule } from "./runSchedule";

const NOW = { day: "2026-03-02", time: "08:00" };
const WEEK = 7 * 24 * 60;

describe("runSchedule", () => {
  it("counts what is ahead from the wait of the step last done", () => {
    const schedule = runSchedule(
      [{ wait_minutes: WEEK, done_on: "2026-03-02", done_time: "07:00" }, {}],
      NOW,
    );

    expect(schedule.waitsUntil).toEqual({ day: "2026-03-09", time: null });
    expect(schedule.steps[1]?.day).toBe("2026-03-09");
  });

  it("drops an earlier wait once a later step was done", () => {
    const schedule = runSchedule(
      [
        { wait_minutes: WEEK, done_on: "2026-03-02", done_time: "07:00" },
        { wait_minutes: 60, done_on: "2026-03-02", done_time: "07:30" },
        {},
      ],
      NOW,
    );

    expect(schedule.waitsUntil).toEqual({ day: "2026-03-02", time: "08:30" });
    expect(schedule.steps[2]).toEqual({ day: "2026-03-02", time: "08:30" });
  });
});
