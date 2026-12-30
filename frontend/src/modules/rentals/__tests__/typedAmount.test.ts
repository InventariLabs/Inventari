import { expect, it } from "vitest";

import { withLanguage } from "@/test/mocks/i18n";

import { typedAmount } from "../lib/money";

it("reads an amount with the language's thousands separator", async () => {
  await withLanguage("pl", () => {
    expect(typedAmount("1 250,50")).toBe("1250.50");
    expect(typedAmount("1 25")).toBeUndefined();
  });
  await withLanguage("de", () => {
    expect(typedAmount("1.250")).toBe("1250");
    expect(typedAmount("1.250,50")).toBe("1250.50");
  });
  expect(typedAmount(" ")).toBeNull();
});
