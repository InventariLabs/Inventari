import { test, expect } from "./fixtures/auth";

/**
 * The module switcher sits in the phone header beside the search, the
 * notification and the account buttons, and takes the room they leave.
 *
 * The name may take up to two lines inside the switch, whatever the language:
 * a name wider than the room wraps instead of ending in an ellipsis, and an
 * unbroken word such as the German "Geräteverfolgung" breaks inside itself
 * rather than run under the search button. The switch still ends before the
 * search button, and the name stays inside both its switch and the header.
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
      expect(nameBox.x).toBeGreaterThanOrEqual(switchBox.x - 0.5);
      expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(
        switchBox.x + switchBox.width + 0.5,
      );
      expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(searchBox.x + 0.5);
      expect(nameBox.y).toBeGreaterThanOrEqual(switchBox.y - 0.5);
      expect(nameBox.y + nameBox.height).toBeLessThanOrEqual(
        switchBox.y + switchBox.height + 0.5,
      );
      expect(nameBox.y).toBeGreaterThanOrEqual(headerBox.y - 0.5);
      expect(nameBox.y + nameBox.height).toBeLessThanOrEqual(
        headerBox.y + headerBox.height + 0.5,
      );
      // Two lines of the trigger's own leading, not a clipped one-line name.
      const nameStyle = await name.evaluate((el) => {
        const computed = getComputedStyle(el);
        return {
          lineHeight: parseFloat(computed.lineHeight),
          textOverflow: computed.textOverflow,
        };
      });
      expect(nameBox.height).toBeLessThanOrEqual(nameStyle.lineHeight * 2 + 1);
      expect(nameStyle.textOverflow).not.toBe("ellipsis");
      expect(
        await name.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);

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

/**
 * A screen outside every module shows the product's wordmark in the same place,
 * with the profile's subtitle. Where the two do not fit beside the actions, the
 * subtitle is cut with an ellipsis inside the wordmark's link.
 */
test.describe("the header's wordmark stays clear of the actions", () => {
  for (const language of ["de", "fr"]) {
    test(`320px: the ${language} wordmark ends before the search button`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      await page.route("**/api/v1/auth/me", async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: { ...(await response.json()), preferred_language: language },
        });
      });
      // The profile with the longest subtitle, whatever the stack was set to.
      await page.route("**/api/v1/organizations/my", async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: {
            ...(await response.json()),
            active_profile_id: "equipment_wms",
          },
        });
      });

      await page.setViewportSize({ width: 320, height: 800 });
      await page.goto("/settings");

      const header = page.locator("header").first();
      const wordmark = header.getByRole("link", { name: /^Inventari / });
      await expect(wordmark).toContainText(
        language === "de" ? "für Unternehmen" : "pour les entreprises",
        { timeout: 15000 },
      );
      await page.evaluate(() => document.fonts.ready);
      const search = header.locator("button[aria-keyshortcuts]:visible");
      await expect(search).toBeVisible();

      const wordmarkBox = (await wordmark.boundingBox())!;
      const searchBox = (await search.boundingBox())!;
      expect(wordmarkBox.x + wordmarkBox.width).toBeLessThanOrEqual(
        searchBox.x + 0.5,
      );
      // The link's box alone would hold while its text ran past it.
      expect(
        await wordmark.evaluate((link) => {
          const right = link.getBoundingClientRect().right;
          return Array.from(link.querySelectorAll("span")).every(
            (part) => part.getBoundingClientRect().right <= right + 0.5,
          );
        }),
      ).toBe(true);
    });
  }
});
