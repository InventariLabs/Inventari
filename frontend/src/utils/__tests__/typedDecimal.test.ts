// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";

import { withLanguage } from "@/test/mocks/i18n";

import {
  decimalForInput,
  moneyForInput,
  setOrganizationCountry,
  typedDecimal,
  typedDecimalInEitherMark,
  typedNumber,
  typedNumberError,
} from "../formatters";

const LANGUAGES = ["en", "pl", "de", "fr", "es", "pt", "ru"] as const;

describe("a typed number with a thousands separator", () => {
  afterEach(() => setOrganizationCountry(null));

  it.each(["de", "es", "pt"] as const)(
    "is read in %s, which groups with a point",
    async (language) => {
      await withLanguage(language, () => {
        expect(typedDecimal("1.250")).toBe("1250");
        expect(typedDecimal("12.500")).toBe("12500");
        expect(typedDecimal("1.250.000")).toBe("1250000");
        expect(typedDecimal("1.250,50")).toBe("1250.50");
        expect(typedDecimal("-1.250")).toBe("-1250");
        expect(typedNumberError("1.250")).toBeUndefined();
        for (const text of ["1.25", "1.5", "0.250", "1.2505", "1250.500"]) {
          expect(typedDecimal(text)).toBe(text);
        }
        for (const text of ["1.25.000", "1.250.00", "1 250", "0.250,5"]) {
          expect(typedNumber(text)).toBeNaN();
        }
      });
    },
  );

  it.each(["pl", "fr", "ru"] as const)(
    "is read in %s, which groups with a space",
    async (language) => {
      await withLanguage(language, () => {
        for (const space of [" ", "\u00a0", "\u202f"]) {
          expect(typedDecimal(`1${space}250`)).toBe("1250");
          expect(typedDecimal(`1${space}250,50`)).toBe("1250.50");
          expect(typedDecimal(`1${space}250${space}000`)).toBe("1250000");
          expect(typedNumber(`1${space}25`)).toBeNaN();
          expect(typedNumber(`0${space}250`)).toBeNaN();
        }
        expect(typedNumber("1.250")).toBe(1.25);
        expect(typedNumber("1.250,50")).toBeNaN();
      });
    },
  );

  it("is asked about in English where either mark may stand", () => {
    expect(typedDecimalInEitherMark("2,5")).toBe("2.5");
    expect(typedDecimalInEitherMark("2.5")).toBe("2.5");
    expect(typedDecimalInEitherMark("0,125")).toBe("0.125");
    for (const text of ["1,250", "1,250,000", "1,250.50", "two", ""]) {
      expect(typedDecimalInEitherMark(text)).toBeNull();
    }
  });

  it("follows a German reader's own marks where either may stand", async () => {
    await withLanguage("de", () => {
      expect(typedDecimalInEitherMark("1,250")).toBe("1.250");
      expect(typedDecimalInEitherMark("1.250,5")).toBe("1250.5");
      expect(typedDecimalInEitherMark("2.5")).toBe("2.5");
    });
  });

  it("is refused in English", () => {
    for (const text of ["1,250", "1 250", "1,250.50"]) {
      expect(typedNumber(text)).toBeNaN();
    }
    expect(typedNumber("1.250")).toBe(1.25);
  });

  it.each([
    ["de", "CH", 1.25],
    ["es", "MX", 1.25],
    ["es", "PE", 1.25],
    ["de", "US", 1.25],
    ["de", "AT", 1250],
    ["pt", "PT", 1250],
    ["es", "BR", 1250],
    ["de", "Deutschland", 1250],
  ] as const)(
    "is decided in %s by whether %s writes a decimal point",
    async (language, country, read) => {
      setOrganizationCountry(country);
      await withLanguage(language, () => {
        expect(typedNumber("1.250")).toBe(read);
        expect(typedNumber("1,250")).toBe(1.25);
      });
    },
  );
});

describe("a number a box opens with", () => {
  afterEach(() => setOrganizationCountry(null));

  it.each(LANGUAGES)("is read back as the same one in %s", async (language) => {
    await withLanguage(language, () => {
      for (const country of [null, "CH", "MX", "PE", "AT", "PT"]) {
        setOrganizationCountry(country);
        for (const stored of [
          "1.25",
          "1.125",
          "12.500",
          "1250",
          "1250.125",
          "1250000",
          "0.007",
        ]) {
          expect(typedNumber(decimalForInput(stored))).toBe(Number(stored));
          expect(typedNumber(moneyForInput(stored))).toBe(Number(stored));
        }
      }
    });
  });
});
