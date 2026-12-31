// @vitest-environment node
import { describe, expect, it } from "vitest";
import { SYSTEM_FIELDS } from "./systemFields";

describe("system field presets", () => {
  it("offers short shelf lives on the expiry date, not only long ones", () => {
    // Fresh food has days to live: a carton of milk or a salad is served by
    // shortcuts nearer than a week.
    const presets = SYSTEM_FIELDS.expiry_date.date_presets ?? [];
    expect(presets.slice(0, 3)).toEqual(["plus1Day", "plus3Days", "plus1Week"]);
    expect(presets).toEqual(
      expect.arrayContaining(["plus2Weeks", "plus1Month"]),
    );
    expect(presets.indexOf("plus1Week")).toBeLessThan(
      presets.indexOf("plus6Months"),
    );
  });
});
