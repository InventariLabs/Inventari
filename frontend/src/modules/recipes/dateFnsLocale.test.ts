import { afterEach, describe, expect, it } from "vitest";
import i18next from "i18next";
import { format } from "date-fns";
import { MAINTAINED_LANGUAGES } from "@/test/languageClasses";
import { setOrganizationCountry } from "@/utils/formatters";
import { dateFnsLocale } from "./dateFnsLocale";

describe("dateFnsLocale — weekday and month names in the reader's language", () => {
  const original = i18next.language;
  afterEach(async () => {
    setOrganizationCountry(null);
    await i18next.changeLanguage(original || "en");
  });

  it.each(MAINTAINED_LANGUAGES.filter((lang) => lang !== "en"))(
    "has a date locale of its own for %s",
    async (lang) => {
      await i18next.changeLanguage(lang);
      expect(dateFnsLocale().code?.split("-")[0]).toBe(lang);
    },
  );

  it("writes a Portuguese weekday and month in Portuguese", async () => {
    await i18next.changeLanguage("pt");
    expect(
      format(new Date(2026, 7, 14), "EEEE d MMM", { locale: dateFnsLocale() }),
    ).toBe("sexta-feira 14 ago");
  });

  it("follows the organization's region in English", async () => {
    await i18next.changeLanguage("en");
    setOrganizationCountry("GB");
    expect(dateFnsLocale().code).toBe("en-GB");
    setOrganizationCountry("US");
    expect(dateFnsLocale().code).toBe("en-US");
  });

  it("leaves another language to its own locale whatever the region", async () => {
    setOrganizationCountry("GB");
    await i18next.changeLanguage("pl");
    expect(dateFnsLocale().code).toBe("pl");
  });
});
