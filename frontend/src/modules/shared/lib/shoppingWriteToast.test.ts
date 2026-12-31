// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  shoppingWriteCounts,
  shoppingWriteMessage,
} from "./shoppingWriteToast";

const t = (key: string, opts?: Record<string, unknown>): string => {
  if (key === "common:shoppingWrite.withList") {
    return `${opts?.text} on ${opts?.list}`;
  }
  const label = key.split(".")[1];
  return `${label} ${opts?.count}`;
};

describe("shoppingWriteCounts", () => {
  it("reads the older raised count when changed_count is absent", () => {
    expect(
      shoppingWriteCounts({ added_count: 2, raised_count: 3 }).changed,
    ).toBe(3);
  });

  it("prefers changed_count when both arrive", () => {
    expect(
      shoppingWriteCounts({
        added_count: 0,
        changed_count: 1,
        raised_count: 0,
      }),
    ).toEqual({ added: 0, changed: 1, removed: 0, listed: 0, written: 1 });
  });
});

describe("shoppingWriteMessage", () => {
  it("names added, changed and removed rows apart", () => {
    expect(
      shoppingWriteMessage(
        t,
        { added: 2, changed: 3, removed: 1, listed: 0, written: 6 },
        "Shopping list",
      ),
    ).toBe("Added 2, changed 3, removed 1 on Shopping list");
  });

  it("is null when nothing was written", () => {
    expect(
      shoppingWriteMessage(t, {
        added: 0,
        changed: 0,
        removed: 0,
        listed: 2,
        written: 0,
      }),
    ).toBeNull();
  });
});
