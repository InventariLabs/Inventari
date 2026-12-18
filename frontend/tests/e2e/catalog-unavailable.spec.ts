import AxeBuilder from "@axe-core/playwright";

import { test, expect } from "./fixtures/base";

/**
 * The start screen a page shows when no translation catalog arrived is
 * readable in the theme the reader chose.
 *
 * The screen replaces the application instead of mounting it, so nothing the
 * application paints on mount is there: it has to take background and text
 * from one theme source itself. `index.html`'s boot screen follows the
 * system's colour scheme, the theme store follows the reader's choice, and a
 * reader who picked the other one from their system is the case where the two
 * disagree. jsdom has no stylesheet, so only a browser can see the colours.
 */
const EVERY_CATALOG = /\/i18n\/.+\.json|\/assets\/i18n-/;

const MISMATCHES = [
  { chosen: "dark", system: "light" },
  { chosen: "light", system: "dark" },
] as const;

for (const { chosen, system } of MISMATCHES) {
  test(`says the app did not load, readably, in a ${chosen} theme on a ${system} system`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: system });
    await page.addInitScript((mode) => {
      localStorage.setItem("i18nextLng", "pl");
      localStorage.setItem(
        "inventari-theme",
        JSON.stringify({ state: { mode }, version: 0 }),
      );
    }, chosen);
    await page.route(EVERY_CATALOG, (route) => route.abort());

    await page.goto("/login");

    await expect(page.getByRole("alert")).toHaveText(
      "Część aplikacji nie wczytała się. Sprawdź połączenie i odśwież stronę.",
    );
    await expect(
      page.getByRole("button", { name: "Odśwież stronę" }),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "pl");

    const { violations } = await new AxeBuilder({ page })
      .withRules(["color-contrast"])
      .analyze();
    expect(violations).toEqual([]);
  });
}
