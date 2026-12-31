import i18next from "i18next";
import { afterEach, describe, expect, it } from "vitest";
import {
  formatDate,
  formatDateNumeric,
  setOrganizationCountry,
} from "./formatters";
import { typedDate } from "./typedDate";

afterEach(async () => {
  setOrganizationCountry(null);
  await i18next.changeLanguage("en");
});

describe("typedDate", () => {
  it.each(["en", "pl", "de", "fr", "es", "pt"])(
    "reads back every month as the date field prints it in %s",
    async (language) => {
      await i18next.changeLanguage(language);
      for (const country of ["US", "GB"]) {
        setOrganizationCountry(country);
        for (let month = 1; month <= 12; month += 1) {
          const day = `2026-${String(month).padStart(2, "0")}-09`;
          expect(typedDate(formatDate(day))).toBe(day);
          expect(typedDate(formatDateNumeric(day))).toBe(day);
        }
      }
    },
  );

  it("takes the numbers in the reader's order", async () => {
    expect(typedDate("5/9/2026")).toBe("2026-05-09");
    setOrganizationCountry("GB");
    expect(typedDate("5/9/2026")).toBe("2026-09-05");
    await i18next.changeLanguage("pl");
    expect(typedDate("5.9.2026")).toBe("2026-09-05");
  });

  it.each([
    ["2026-9-5", "2026-09-05"],
    ["9-5-26", "2026-09-05"],
    [" 9 5 2026 ", "2026-09-05"],
    ["5 September 2026", "2026-09-05"],
    ["2/29/2028", "2028-02-29"],
  ])("reads %s", (text, day) => {
    expect(typedDate(text)).toBe(day);
  });

  it.each([
    "",
    "9/5",
    "9/5/202",
    "9/5/0026",
    "13/5/2026",
    "2/29/2026",
    "0/5/2026",
    "Ju 5, 2026",
    "Sep Sep 2026",
    "soon",
    "9/5/2026/1",
  ])("names no day in %j", (text) => {
    expect(typedDate(text)).toBeNull();
  });
});
