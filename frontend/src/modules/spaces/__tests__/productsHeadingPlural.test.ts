// @vitest-environment node
import { createInstance } from "i18next";
import { expect, it } from "vitest";

import locationsPl from "@/i18n/locales/pl/locations.json";

// The number stands in parentheses after the noun, so it does not govern the
// noun's case: the heading is nominative for every count.
it.each([
  [1, "Produkt (1)"],
  [3, "Produkty (3)"],
  [15, "Produkty (15)"],
])(
  "heads a place's %i products in the nominative in Polish",
  async (count, heading) => {
    const i18n = createInstance();
    await i18n.init({
      lng: "pl",
      resources: { pl: { locations: locationsPl } },
    });
    expect(i18n.t("locations:detail.products", { count })).toBe(heading);
  },
);
