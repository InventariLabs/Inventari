import { test, expect } from "./fixtures/auth";

/**
 * The module switcher sits in the phone header beside the search, the
 * notification and the account buttons, and takes the room they leave.
 *
 * The name stays on one line there, whatever the language: a name with a
 * space in it wrapped onto two lines at phone width, and an unbroken word
 * such as the German "Geräteverfolgung" ran under the search button. Where
 * the name is wider than the room, the trigger cuts it short with an
 * ellipsis instead of covering the buttons beside it.
 */
test.describe("the header's module name stays in its own box", () => {
  for (const { width, language } of [
    { width: 390, language: "pl" },
    { width: 360, language: "de" },
    { width: 320, language: "de" },
  ]) {
    test(`${width}px: the ${language} equipment title stays inside its switch`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      // The German catalogs give the longest module names and the Polish one
      // the name with a space; the route override leaves the account's own
      // preference untouched.
      await page.route("**/api/v1/auth/me", async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: { ...(await response.json()), preferred_language: language },
        });
      });

      await page.setViewportSize({ width, height: 800 });
      await page.goto("/equipment/assets");

      const header = page.locator("header").first();
      const switcher = header.locator("[data-module-switcher] button");
      await expect(switcher).toBeVisible({ timeout: 15000 });
      // The route override changes the language after the shell has painted;
      // measuring before the name and the web font settle reads the first
      // frame's width, not the one the reader sees.
      await expect(switcher.locator("span").first()).toHaveText(
        language === "pl" ? "Śledzenie sprzętu" : "Geräteverfolgung",
      );
      await page.evaluate(() => document.fonts.ready);
      const search = header.locator("button[aria-keyshortcuts]:visible");
      await expect(search).toBeVisible();

      const switchBox = (await switcher.boundingBox())!;
      const searchBox = (await search.boundingBox())!;
      expect(switchBox.x + switchBox.width).toBeLessThanOrEqual(
        searchBox.x + 0.5,
      );

      const name = switcher.locator("span").first();
      const nameBox = (await name.boundingBox())!;
      const headerBox = (await header.boundingBox())!;
      expect(nameBox.y).toBeGreaterThanOrEqual(headerBox.y - 0.5);
      expect(nameBox.y + nameBox.height).toBeLessThanOrEqual(
        headerBox.y + headerBox.height + 0.5,
      );
      // One line of text: the trigger and its name cannot grow into the
      // actions, so the name is cut where it is wider than the room.
      expect(nameBox.height).toBeLessThan(28);
      expect(
        await name.evaluate(
          (el) => getComputedStyle(el).textOverflow === "ellipsis",
        ),
      ).toBe(true);
      if (width === 390) {
        // The Polish name with a space fits whole at this width; the
        // ellipsis is only the stop for a name the actions leave no room
        // for.
        expect(
          await name.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
      }

      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
    });
  }
});
