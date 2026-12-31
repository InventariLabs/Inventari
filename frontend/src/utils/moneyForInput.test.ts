// @vitest-environment node
import { describe, expect, it } from "vitest";

import { withLanguage } from "@/test/mocks/i18n";
import { moneyForInput } from "@/utils/formatters";

describe("moneyForInput", () => {
  it("opens a stored price with the two places money is written with", () => {
    expect(moneyForInput("12.500000")).toBe("12.50");
    expect(moneyForInput("7")).toBe("7.00");
    expect(moneyForInput("0.007120")).toBe("0.00712");
  });

  it("uses the reader's decimal mark and leaves nothing empty", async () => {
    expect(moneyForInput(null)).toBe("");
    await withLanguage("pl", () => {
      expect(moneyForInput("12.5")).toBe("12,50");
    });
  });
});
