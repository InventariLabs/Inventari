import { describe, expect, it } from "vitest";
import type { TFunction } from "i18next";
import { weight } from "@/modules/maker/lib/weight";

const t = ((key: string) => key) as unknown as TFunction<"maker">;

describe("a weight as a kitchen scale reads it", () => {
  it("writes kilograms to ten grams", () => {
    expect(weight(t, "3876.30")).toMatch(/^3[.,]88\b/);
    expect(weight(t, "1018")).toMatch(/^1[.,]02\b/);
    expect(weight(t, "2900")).toMatch(/^2[.,]9\b/);
  });

  it("writes grams whole below a kilogram, and a few grams to a tenth", () => {
    expect(weight(t, "876.3")).toMatch(/^876\b/);
    expect(weight(t, "7.24")).toMatch(/^7[.,]2\b/);
  });
});
