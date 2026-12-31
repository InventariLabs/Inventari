// @vitest-environment node
/**
 * What must hold: the ratchet counts the casts that switch the type checker
 * off in test code, and refuses a file that holds more of them than recorded.
 */
import { describe, expect, it } from "vitest";

import { countCasts, grown, isTestCode } from "./check-test-casts.mjs";

describe("countCasts", () => {
  it.each([
    ["as unknown as", "const a = {} as unknown as Item;"],
    ["as any", "const a = {} as any;"],
    ["as never", "mock.mockResolvedValue([] as never);"],
    ["a parenthesised unknown", "const a = ({} as unknown) as Item;"],
    ["a cast broken over lines", "const a = {} as unknown as\n  Item;"],
    ["a cast in JSX", "const a = <View item={{} as unknown as Item} />;"],
  ])("counts %s once", (_name, source) => {
    expect(countCasts(source, "a.test.tsx")).toBe(1);
  });

  it.each([
    ["a single cast the checker still compares", "const a = {} as Item;"],
    ["an unknown on its own", "const a = {} as unknown;"],
    ["as const", 'const a = ["x"] as const;'],
    ["a mention in a comment", "// never write `{} as any` here\n"],
    ["a mention in a string", 'it("is read as never expiring", () => {});'],
  ])("ignores %s", (_name, source) => {
    expect(countCasts(source, "a.test.tsx")).toBe(0);
  });

  it("counts every one", () => {
    const source = "f(a as never, b as any, c as unknown as Item);";
    expect(countCasts(source, "a.test.ts")).toBe(3);
  });
});

describe("isTestCode", () => {
  it.each([
    "src/modules/maker/pages/Page.test.tsx",
    "src/lib/api/client.test.ts",
    "src/test/factories/item.ts",
  ])("covers %s", (path) => {
    expect(isTestCode(path)).toBe(true);
  });

  it.each(["src/modules/maker/pages/Page.tsx", "src/lib/testing.ts"])(
    "leaves %s to the compiler",
    (path) => {
      expect(isTestCode(path)).toBe(false);
    },
  );
});

describe("grown", () => {
  it("names a file that holds more than recorded, and a new one", () => {
    expect(
      grown({ "a.test.ts": 3, "b.test.ts": 1 }, { "a.test.ts": 2 }),
    ).toEqual([
      { file: "a.test.ts", count: 3, allowed: 2 },
      { file: "b.test.ts", count: 1, allowed: 0 },
    ]);
  });

  it("passes a file that holds as many or fewer", () => {
    expect(
      grown({ "a.test.ts": 1 }, { "a.test.ts": 2, "b.test.ts": 4 }),
    ).toEqual([]);
  });
});
