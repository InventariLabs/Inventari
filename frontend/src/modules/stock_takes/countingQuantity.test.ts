import i18next from "i18next";
import { describe, it, expect } from "vitest";
import {
  countedAmount,
  countedText,
  decimalsAllowedBy,
  fitsUnitStep,
} from "./countingQuantity";
import { withLanguage } from "@/test/mocks/i18n";

describe("countedAmount", () => {
  it("reads a decimal the way it was typed", () => {
    expect(countedAmount("2.1")).toBe(2.1);
  });

  it("accepts the comma a European keyboard puts there", async () => {
    await withLanguage("pl", async () => {
      expect(countedAmount("2,1")).toBe(2.1);
      expect(countedAmount("1,25")).toBe(1.25);
    });
  });

  it("reads no count from a comma that may separate thousands", () => {
    expect(countedAmount("1,250")).toBeNull();
  });

  it("reads the finished count of one typed with a thousands separator", async () => {
    await withLanguage("de", () => {
      expect(["1.2", "1.25", "1.250"].map(countedAmount)).toEqual([
        1.2, 1.25, 1250,
      ]);
      expect(countedAmount(countedText("1.125"))).toBe(1.125);
    });
    await withLanguage("pl", () => {
      expect(countedAmount("1 250,5")).toBe(1250.5);
      expect(countedAmount("1.250")).toBe(1.25);
    });
  });

  it("reads a number still being typed as the part already there", () => {
    // "2." is one keystroke inside "2.1"; answering null here would blank the
    // box under the typist's finger.
    expect(countedAmount("2.")).toBe(2);
  });

  it("calls an empty box nothing rather than zero", () => {
    expect(countedAmount("")).toBeNull();
    expect(countedAmount("   ")).toBeNull();
    expect(countedAmount(undefined)).toBeNull();
  });

  it("refuses text that is not a count", () => {
    expect(countedAmount("abc")).toBeNull();
    expect(countedAmount("-1")).toBeNull();
    expect(countedAmount("1e3")).toBeNull();
  });
});

describe("fitsUnitStep", () => {
  it("lets a kilogram be stated in thousandths", () => {
    expect(fitsUnitStep(2.1, "0.001000")).toBe(true);
    expect(fitsUnitStep(2.103, "0.001000")).toBe(true);
  });

  it("refuses more decimals than the unit's step", () => {
    expect(fitsUnitStep(2.1234, "0.001000")).toBe(false);
  });

  it("refuses a fraction of something counted in pieces", () => {
    expect(fitsUnitStep(3.5, "1.000000")).toBe(false);
    expect(fitsUnitStep(3, "1.000000")).toBe(true);
  });

  it("lets a part of one piece through where the row is an opened package", () => {
    // 0.8 pcs is what a bag opened by cooking holds, and 0 pcs is an empty
    // shelf; neither is a fraction of a sealed piece.
    expect(fitsUnitStep(0.8, "1.000000", true)).toBe(true);
    expect(fitsUnitStep(0, "1.000000", true)).toBe(true);
    // A whole piece and a fraction is still two records.
    expect(fitsUnitStep(1.5, "1.000000", true)).toBe(false);
  });

  it("refuses the same fraction on a row that is not an opened package", () => {
    expect(fitsUnitStep(0.8, "1.000000")).toBe(false);
  });

  it("asks nothing of a row that carries no unit", () => {
    expect(fitsUnitStep(3.5, null)).toBe(true);
    expect(fitsUnitStep(3.5, undefined)).toBe(true);
  });
});

describe("decimalsAllowedBy", () => {
  it("counts the places the step leaves, not the zeros the column carries", () => {
    // numeric(12,6) serializes 0.001 as "0.001000"; the message must say
    // three places, which is what the unit actually allows.
    expect(decimalsAllowedBy("0.001000")).toBe(3);
    expect(decimalsAllowedBy("0.01")).toBe(2);
    expect(decimalsAllowedBy("1.000000")).toBe(0);
  });
});

describe("countedText", () => {
  it("opens a stored count with the reader's decimal mark", async () => {
    await i18next.changeLanguage("pl");
    expect(countedText("1.500")).toBe("1,5");
    await i18next.changeLanguage("en");
    expect(countedText("1.500")).toBe("1.5");
  });
});
