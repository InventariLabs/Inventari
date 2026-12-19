import { test, expect } from "./fixtures/auth";
import type { Locator, Page } from "@playwright/test";

/**
 * The tab strips of Stock movements, Statistics and Document history must show
 * every tab whole on a 390 px phone screen, so each strip wraps its tabs onto
 * the next line instead of hiding them sideways.
 */
const WIDTH = 390;

async function expectStripInsidePhone(
  page: Page,
  strip: Locator,
  label: string,
) {
  await expect(strip, `${label} is visible`).toBeVisible({ timeout: 15000 });
  expect(
    await strip.evaluate((el) => getComputedStyle(el).flexWrap),
    `${label} wraps its tabs`,
  ).toBe("wrap");
  expect(
    await strip.evaluate((el) => el.scrollWidth - el.clientWidth),
    `${label} hides no tabs sideways`,
  ).toBeLessThanOrEqual(1);

  const tabs = strip.locator('[role="tab"], a');
  const count = await tabs.count();
  expect(count, `${label} has tabs`).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const box = await tabs.nth(i).boundingBox();
    expect(box, `${label} tab ${i + 1} has a box`).not.toBeNull();
    expect(
      box!.x,
      `${label} tab ${i + 1} starts on screen`,
    ).toBeGreaterThanOrEqual(0);
    expect(
      box!.x + box!.width,
      `${label} tab ${i + 1} ends on screen`,
    ).toBeLessThanOrEqual(WIDTH);
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
    "the page has no sideways overflow",
  ).toBeLessThanOrEqual(0);
}

test.describe("tab strips on a phone", () => {
  test("show every tab whole at 390 px", async ({
    page,
    authenticatedPage,
  }) => {
    await page.setViewportSize({ width: WIDTH, height: 844 });

    await page.goto("/inventory/moves");
    await expectStripInsidePhone(
      page,
      page.getByRole("tablist"),
      "Stock movements",
    );

    await page.goto("/inventory/stats");
    const waste = page.locator('nav a[href="/inventory/stats/waste"]');
    await expectStripInsidePhone(page, waste.locator("xpath=.."), "Statistics");

    await page.goto("/warehouse/history");
    await expectStripInsidePhone(
      page,
      page.getByRole("tablist"),
      "Document history",
    );
  });
});
