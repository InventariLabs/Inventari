import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/auth";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";
import { ApiHelper } from "./helpers/api";
import { countApiReads } from "./helpers/request-budget";

/**
 * The start page on a phone, at home and in a company: the product added last is
 * on the first screen, one of it is used in three taps, four tiles switch the
 * list under them, and older products are a page further. On a wide screen the
 * page stays the overview.
 *
 * The organization is shared, so its newest products are another spec's: the
 * page's own request is narrowed on its way out to the one this run added.
 */
const PHONE = { width: 390, height: 844 };
const NARROW = { width: 360, height: 800 };

const tag = `zs${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PRODUCT = `Plum jam ${tag}`;
// Long names, the longest a list has to make room for.
const PLACE = `Cupboard over the fridge in the summer kitchen ${tag}`;
// A word of its own: it finds neither the product above nor its place.
const SHELF = `pg${tag.slice(2)}`;
const ON_SHELF = 12;
const LONG = `Rhubarb and strawberry preserve from grandmother's garden, unsweetened ${SHELF}`;

let placeId: string;
let itemId: string;
const shelfIds: string[] = [];

// One worker for the file: the names below are made once and created once.
test.describe.configure({ mode: "default" });

test.beforeAll(async ({ request }) => {
  const api = new ApiHelper(request);
  const { access_token: token } = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
  ({ id: placeId } = await api.createStorage(token, { name: PLACE }));
  ({ id: itemId } = await api.createItem(token, {
    name: PRODUCT,
    quantity: 6,
    location_id: placeId,
  }));
  // Twelve more, the long one added last, so a second page holds the first two.
  for (let n = 1; n <= ON_SHELF; n += 1) {
    const { id } = await api.createItem(token, {
      name: n === ON_SHELF ? LONG : `Jar ${n} ${SHELF}`,
      quantity: n === ON_SHELF ? 1000 : 3,
      location_id: placeId,
    });
    shelfIds.push(id);
  }
});
test.afterAll(async ({ request }) => {
  const api = new ApiHelper(request);
  const { access_token: token } = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
  for (const id of [itemId, ...shelfIds]) await api.deleteItem(token, id);
  // Its movements keep the place, which the other specs put up with.
  await api.deleteStorage(token, placeId).catch(() => {});
});

/** The page's list of newest products holds only what this spec added. */
async function onlyOurNewest(page: Page, word = PRODUCT) {
  await page.route("**/api/v1/items?*sort_by=created_at*", async (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("search", word);
    await route.continue({ url: url.toString() });
  });
}

/** The organization as one with another profile sees it; nothing is written. */
async function asCompany(page: Page) {
  await page.route("**/api/v1/profiles*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const profile of body.items) {
      if (profile.seed_profile === "food_home")
        profile.seed_profile = "warehouse_logistics";
    }
    await route.fulfill({ response, json: body });
  });
}

const tile = (page: Page, name: string) =>
  page.getByRole("tab", { name, exact: true });

const sidewaysScroll = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

test.describe("on a phone in a home", () => {
  test.use({ viewport: PHONE });

  test("one of the product added last is used in three taps, and its row says so", async ({
    page,
    authenticatedPage,
  }) => {
    await onlyOurNewest(page);
    await page.goto("/inventory");

    const row = page.getByTestId("item-row").filter({ hasText: PRODUCT });
    await expect(row).toContainText("6 pcs.", { timeout: 15000 });
    // Whole on the first screen, clear of the bar at the bottom.
    const box = (await row.boundingBox())!;
    const bar = (await page
      .getByRole("button", { name: "More", exact: true })
      .boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y);

    await row.getByRole("button", { name: PRODUCT }).click();
    await page
      .getByRole("dialog", { name: PRODUCT })
      .getByRole("button", { name: "Use", exact: true })
      .click();
    await page.getByRole("button", { name: "Remove 1 pcs." }).click();

    await expect(row).toContainText("5 pcs.");
  });

  test("the tiles switch the list, each read only once its tile is open", async ({
    page,
    authenticatedPage,
  }) => {
    await onlyOurNewest(page);
    const tally = countApiReads(page);
    const readsOf = (path: string) =>
      tally.reads.filter((read) => read.split("?")[0] === `/api/v1${path}`);
    await page.goto("/inventory");
    await expect(page.getByTestId("item-row")).toHaveCount(1, {
      timeout: 15000,
    });
    await page.waitForLoadState("networkidle");
    expect(readsOf("/locations/tree")).toEqual([]);
    expect(readsOf("/stock-moves")).toEqual([]);
    expect(readsOf("/shopping-lists")).toEqual([]);

    await tile(page, "Locations").click();
    const place = page.getByRole("link", { name: PLACE });
    await expect(place).toBeVisible();
    await expect(page.getByTestId("item-row")).toHaveCount(0);
    await expect(page).toHaveURL(/\/inventory\?tab=places$/);

    await tile(page, "Movements").click();
    await expect(page.getByRole("link", { name: "Journal" })).toBeVisible();
    await expect(place).toHaveCount(0);

    await tile(page, "Shopping").click();
    await expect(
      page
        .getByRole("tabpanel", { name: "Shopping" })
        .getByRole("link", { name: "Manage" }),
    ).toHaveAttribute("href", "/shopping-lists");

    await tile(page, "Products").click();
    await expect(page.getByTestId("item-row")).toHaveCount(1);
    await expect(page).toHaveURL(/\/inventory$/);
  });

  test("Back returns to the tile that was open", async ({
    page,
    authenticatedPage,
  }) => {
    await onlyOurNewest(page);
    await page.goto("/inventory?tab=places");
    await page.getByRole("link", { name: PLACE }).click();
    await expect(page).toHaveURL(new RegExp(`/inventory/locations/${placeId}`));
    await page.goBack();
    await expect(tile(page, "Locations")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByRole("link", { name: PLACE })).toBeVisible();

    await tile(page, "Products").click();
    await page
      .getByTestId("item-row")
      .getByRole("button", { name: PRODUCT })
      .click();
    await page.getByRole("link", { name: "Details and history" }).click();
    await expect(page).toHaveURL(new RegExp(`/inventory/items/${itemId}`));
    await expect(
      page.getByRole("heading", { name: PRODUCT, level: 1 }),
    ).toBeVisible();
    await page.goBack();
    await expect(tile(page, "Products")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByTestId("item-row")).toHaveCount(1);
  });

  test("the search opens the product list ready to type in", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/inventory");
    await page.getByRole("link", { name: "Search products…" }).click();
    await expect(page).toHaveURL(/\/inventory\/items$/);
    const search = page.getByRole("textbox", { name: "Search products…" });
    await expect(search).toBeFocused();
    await search.pressSequentially(tag);
    await expect(
      page.getByTestId("item-row").filter({ hasText: PRODUCT }),
    ).toBeVisible();
  });
});

test.describe("on a phone in a company", () => {
  test.use({ viewport: PHONE });

  test.beforeEach(async ({ page }) => {
    await asCompany(page);
    await onlyOurNewest(page, SHELF);
  });

  test("a product is found and used from the overview", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/inventory");

    const row = page
      .getByTestId("item-row")
      .filter({ hasText: `Jar 11 ${SHELF}` });
    await expect(row).toContainText("3 pcs.", { timeout: 15000 });
    await row.getByRole("button", { name: `Jar 11 ${SHELF}` }).click();
    await page
      .getByRole("dialog", { name: `Jar 11 ${SHELF}` })
      .getByRole("button", { name: "Remove 1 pcs." })
      .click();
    // A company says why; the button that confirms carries the same words.
    await page
      .getByRole("alertdialog", { name: "Remove from stock" })
      .getByRole("button", { name: "Remove 1 pcs." })
      .click();

    await expect(row).toContainText("2 pcs.");
  });

  test("a turned page starts at its top and is there again after a product", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/inventory");
    const panel = page.getByRole("tabpanel", { name: "Products" });
    const rows = panel.getByTestId("item-row");
    await expect(rows).toHaveCount(10, { timeout: 15000 });
    await expect(panel.getByText("1–10 of 12")).toBeVisible();

    await panel.getByRole("button", { name: "Next page" }).click();
    await expect(rows).toHaveCount(2);
    await expect(page).toHaveURL(/\/inventory\?page=2$/);
    await expect(
      panel.getByRole("link", { name: "Search products…" }),
    ).toBeInViewport();
    await expect(panel.getByRole("link", { name: "All (12)" })).toBeVisible();

    await rows.getByRole("button", { name: `Jar 1 ${SHELF}` }).click();
    await page.getByRole("link", { name: "Product details" }).click();
    await expect(
      page.getByRole("heading", { name: `Jar 1 ${SHELF}`, level: 1 }),
    ).toBeVisible();
    await page.goBack();

    await expect(page).toHaveURL(/\/inventory\?page=2$/);
    await expect(panel.getByText("11–12 of 12")).toBeVisible();
    await expect(rows).toHaveCount(2);
  });
});

for (const profile of ["a home", "a company"]) {
  test(`nothing in ${profile} is cut or wider than a 360 px screen`, async ({
    page,
    authenticatedPage,
  }) => {
    await page.setViewportSize(NARROW);
    if (profile === "a company") await asCompany(page);
    // The longest range the bar can be asked to hold here, four digits each.
    await page.route("**/api/v1/items?*sort_by=created_at*", async (route) => {
      const url = new URL(route.request().url());
      url.searchParams.set("search", SHELF);
      url.searchParams.set("offset", "0");
      const response = await route.fetch({ url: url.toString() });
      await route.fulfill({
        response,
        json: { ...(await response.json()), total: 9999 },
      });
    });
    await page.route("**/api/v1/items/attention-counts*", (route) =>
      route.fulfill({
        json: {
          expired: 1280,
          expiring_soon: 2450,
          low_stock: 1300,
          records: 5030,
        },
      }),
    );
    await page.goto("/inventory?page=900");
    const panel = page.getByRole("tabpanel");
    await expect(panel.getByTestId("item-row")).toHaveCount(10, {
      timeout: 15000,
    });

    for (const language of ["en", "pl", "de", "fr", "es", "pt"]) {
      await page.evaluate(
        (code) => window.inventariI18n!.changeLanguage(code),
        language,
      );
      await expect(panel.getByText(/8[\s.,\u00a0\u202f]?991/)).toBeVisible();
      for (const tab of await page.getByRole("tab").all()) {
        await tab.click();
        await expect(tab).toHaveAttribute("aria-selected", "true");
        await page.waitForLoadState("networkidle");
        expect(await sidewaysScroll(page), language).toBe(0);
        expect(
          await tab.evaluate((t) => t.scrollWidth - t.clientWidth),
          language,
        ).toBe(0);
      }
      const tops = await page
        .getByRole("tab")
        .evaluateAll((tabs) => tabs.map((t) => t.getBoundingClientRect().top));
      expect(new Set(tops).size, `${language}: one row of tiles`).toBe(1);
      await page.getByRole("tab").first().click();
      // The range and the arrows share one line, as tall as an arrow.
      const bar = panel
        .getByText(/8[\s.,\u00a0\u202f]?991/)
        .locator("xpath=ancestor::div[1]");
      expect((await bar.boundingBox())!.height, language).toBe(36);
    }
  });
}

/**
 * The last letter of a word may reach past its box ("y", "w"), and a label that
 * hides its overflow cuts it there: so it looks the same with nothing hidden.
 */
test.describe("on a sharp phone screen", () => {
  // At one pixel per point the cut edge is too faint to tell.
  test.use({ viewport: PHONE, deviceScaleFactor: 2 });

  test("the phone's menu cuts no letter of its words", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/inventory");
    await expect(
      page.getByRole("button", { name: "More", exact: true }),
    ).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => window.inventariI18n!.changeLanguage("pl"));
    await page.getByRole("button", { name: "Więcej", exact: true }).click();

    for (const word of ["Stany", "Ruchy", "Etykiety"]) {
      const label = page
        .getByRole("link", { name: word, exact: true })
        .getByText(word, { exact: true });
      // Waits for the menu to stop moving; the pointer then leaves, as a hover
      // tint still fading would differ between the two pictures.
      await label.click({ trial: true });
      await page.mouse.move(0, 0);
      const box = (await label.boundingBox())!;
      const clip = {
        x: box.x - 3,
        y: box.y - 3,
        width: box.width + 6,
        height: box.height + 6,
      };
      const still = { clip, animations: "disabled" as const };
      const asDrawn = await page.screenshot(still);
      await label.evaluate((element) => (element.style.overflow = "visible"));
      const whole = await page.screenshot(still);
      expect(asDrawn.equals(whole), word).toBe(true);
    }
  });
});

test("the start page on a wide screen has no tiles", async ({
  page,
  authenticatedPage,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/inventory");

  await expect(page.getByRole("heading", { name: "My locations" })).toBeVisible(
    { timeout: 15000 },
  );
  await expect(page.getByRole("tab")).toHaveCount(0);
});
