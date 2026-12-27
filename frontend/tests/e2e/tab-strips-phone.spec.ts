import { test, expect } from "./fixtures/auth";
import type { Locator, Page } from "@playwright/test";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * What a 390 px phone shows of a strip of tabs or filters: one line, and where
 * that line is cut, an arrow says so and leads to the rest.
 */
const WIDTH = 390;

async function expectNoSidewaysPage(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
    "the page has no sideways overflow",
  ).toBeLessThanOrEqual(0);
}

/** Polish labels are longer than English ones, so more strips are cut. */
async function readInPolish(page: Page) {
  await page.evaluate(() =>
    (
      window as {
        inventariI18n?: { changeLanguage: (language: string) => unknown };
      }
    ).inventariI18n!.changeLanguage("pl"),
  );
}

/** The page's filters: a strip of tabs, or a list's row of filter chips. */
function filterStrip(page: Page) {
  // The chip row's arrows stand beside its scrolling track, in the box around.
  const chips = page.getByTestId("filter-ALL").locator("xpath=../..");
  return page.getByRole("tablist").or(chips);
}

/** Taps the strip's arrow until it is gone; the last entry then stands whole. */
async function expectArrowLeadsToLast(
  page: Page,
  strip: Locator,
  last: Locator,
) {
  await expect(strip).toBeVisible({ timeout: 15000 });
  const onward = strip.locator('[data-scroll-arrow="end"]');
  await expect(onward).toBeVisible();
  // Layout sizes, whole pixels, while the page may still be sliding in.
  const size = await onward.evaluate((el: HTMLElement) => [
    el.offsetWidth,
    el.offsetHeight,
  ]);
  expect(Math.min(...size), "a thumb hits the arrow").toBeGreaterThanOrEqual(
    44,
  );
  const box = (await onward.boundingBox())!;
  // All of that height answers the thumb, also where it reaches past the row.
  expect(
    await onward.evaluate((el) => {
      const { left, width, top, bottom } = el.getBoundingClientRect();
      return [top + 1, bottom - 1].every((y) =>
        el.contains(document.elementFromPoint(left + width / 2, y)),
      );
    }),
    "nothing covers the arrow",
  ).toBe(true);
  expect(box.x + box.width).toBeLessThanOrEqual(WIDTH);
  await expectNoSidewaysPage(page);

  await expect(async () => {
    if (await onward.isVisible()) await onward.click({ timeout: 1000 });
    await expect(onward).toBeHidden({ timeout: 700 });
  }).toPass({ timeout: 10000 });
  await expect(last).toBeInViewport({ ratio: 1 });
  await expect(strip.locator('[data-scroll-arrow="start"]')).toBeVisible();
}

test.describe("tab strips on a phone", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: WIDTH, height: 844 });
  });

  for (const path of [
    "/warehouse/settings",
    "/approvals",
    "/recipes/ingredient-data",
    // Narrowed, so that a list with no batches still shows its filters.
    "/maker/production?status=DRAFT",
    "/purchase-orders",
  ]) {
    test(`an arrow leads to the last tab of ${path}`, async ({
      page,
      authenticatedPage,
    }) => {
      await page.goto(path);
      const strip = filterStrip(page);
      await expect(strip).toBeVisible({ timeout: 15000 });
      await readInPolish(page);
      const entries = strip
        .getByRole("tab")
        .or(strip.locator('[data-testid^="filter-"]'));
      await expectArrowLeadsToLast(page, strip, entries.last());
    });
  }

  test("an arrow leads to the last tab of a partner", async ({
    page,
    request,
    authenticatedPage,
  }) => {
    const api = new ApiHelper(request);
    const { access_token: token } = await api.login(
      ADMIN_EMAIL,
      ADMIN_PASSWORD,
    );
    const partner = await api.createPartner(token, {
      name: `E2E-Partner-Tabs-${crypto.randomUUID()}`,
      type: "both",
    });
    try {
      await page.goto(`/partners/${partner.id}`);
      const strip = page.getByRole("tablist");
      await expectArrowLeadsToLast(page, strip, strip.getByRole("tab").last());
    } finally {
      await api.deletePartner(token, partner.id).catch(() => {});
    }
  });

  // A choice between two ways to fill a form is read whole, not scrolled to.
  for (const width of [360, 320]) {
    test(`the photo switch of a new product stands whole at ${width}px`, async ({
      page,
      authenticatedPage,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/inventory/items/add");
      const strip = page.getByRole("tablist");
      await expect(strip).toBeVisible({ timeout: 15000 });
      await readInPolish(page);
      for (const name of ["Rozpoznaj ze zdjęcia", "Dodaj ręcznie"]) {
        const tab = strip.getByRole("tab", { name });
        await expect(tab).toBeInViewport({ ratio: 1 });
        const icon = (await tab.locator("svg").boundingBox())!;
        expect(Math.round(icon.width), "the icon is not squeezed").toBe(14);
      }
      await expect(strip.locator("[data-scroll-arrow]:visible")).toHaveCount(0);
    });
  }

  test("statistics keeps its tabs on one line, level with the settings gear", async ({
    page,
    authenticatedPage,
  }) => {
    // The fourth tab, which an organization's profile may switch off.
    await page.route("**/api/v1/stats/config", async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), enable_analytics: true },
      });
    });
    await page.goto("/inventory/stats/analytics");

    const last = page.locator('nav a[href="/inventory/stats/reconciliation"]');
    const strip = page.locator(
      'nav:has(a[href="/inventory/stats/reconciliation"])',
    );
    await expect(last).toBeAttached({ timeout: 15000 });
    await readInPolish(page);
    // All three read in one go: the page may still be sliding in.
    const [first, final, gear] = await strip.evaluate((el) =>
      [
        'a[href="/inventory/stats"]',
        'a[href="/inventory/stats/reconciliation"]',
        'a[href="/settings/modules/stats"]',
      ].map((selector) => {
        const box = el.querySelector(selector)!.getBoundingClientRect();
        return box.y + box.height / 2;
      }),
    );
    expect(final, "one line of tabs").toBeCloseTo(first, 0);
    expect(
      Math.abs(gear - first),
      "the gear stands level with the tabs",
    ).toBeLessThanOrEqual(3);

    await expectArrowLeadsToLast(page, strip, last);
    await expect(
      strip.locator('a[href="/settings/modules/stats"]'),
    ).toBeInViewport({ ratio: 1 });
  });
});
