import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetPickedRun, readPickedRun, rememberPickedRun } from "./pickedRun";
import type { PickingItem } from "./types/core";

const HOUR = 60 * 60 * 1000;

const line = (id: string, substitute_name: string | null) =>
  ({ ingredient_id: id, name: id, substitute_name }) as PickingItem;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-05-04T08:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("the picked run a recipe waits to be cooked from", () => {
  it("holds its session and what stood in for what, for that recipe only", () => {
    rememberPickedRun("r1", "s1", [
      line("parmesan", "Gouda"),
      line("egg", null),
    ]);

    expect(readPickedRun("r1")).toEqual({
      sessionId: "s1",
      substitutes: { parmesan: "Gouda" },
    });
    expect(readPickedRun("r2")).toBeUndefined();
  });

  it("lasts from the morning to the evening, not to the next dinner", () => {
    rememberPickedRun("r1", "s1", []);

    vi.setSystemTime(Date.now() + 16 * HOUR);
    expect(readPickedRun("r1")?.sessionId).toBe("s1");
    vi.setSystemTime(Date.now() + 1);
    expect(readPickedRun("r1")).toBeUndefined();
  });

  it("is forgotten by name only when it is the one named", () => {
    rememberPickedRun("r1", "s2", []);

    forgetPickedRun("r1", "s1");
    expect(readPickedRun("r1")?.sessionId).toBe("s2");
    forgetPickedRun("r1", "s2");
    expect(readPickedRun("r1")).toBeUndefined();
  });

  it.each(["not json", "null", "[]", '{"sessionId":7,"at":0}', '{"at":1}'])(
    "reads nothing out of %s",
    (stored) => {
      localStorage.setItem("recipes:picked-run:r1", stored);
      expect(readPickedRun("r1")).toBeUndefined();
    },
  );
});
