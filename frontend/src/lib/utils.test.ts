// @vitest-environment node
import { describe, expect, it } from "vitest";
import { cn } from "./utils";

describe("cn", () => {
  it.each(["control", "control-sm", "control-lg", "record-row", "touch"])(
    "lets the last height win between the named size %s and a number",
    (name) => {
      expect(cn(`h-${name}`, "h-8")).toBe("h-8");
      expect(cn("h-8", `h-${name}`)).toBe(`h-${name}`);
      expect(cn(`min-h-${name}`, "min-h-0")).toBe("min-h-0");
      expect(cn("h-8 w-8", `w-${name}`)).toBe(`h-8 w-${name}`);
    },
  );
});
