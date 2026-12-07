import type { Page } from "@playwright/test";

import { test, expect } from "./fixtures/auth";

/**
 * The onboarding wizard at a phone width, measured in a real browser.
 *
 * JSDOM has no layout, so a class-name assertion would pass on a footer whose
 * pieces already sit off the screen. At 360 px the currency block kept its
 * 192 px select beside the hint, the button row followed to the right of both
 * and nothing wrapped: the page grew sideways and "Get started" sat at
 * x=397..537, outside the screen — 90 px of overflow on the first step and
 * 177 px on the second, where the back button joins the row. The footer is
 * the assertion here: no horizontal scroll, and the primary action inside
 * the screen on both steps.
 *
 * The exit pair is measured the same way. Its boxes and the boxes of the
 * mode cards and the module rows never share a point, at the scroll stop that
 * puts a row in the corner the pair occupies at the top, and a tap there never
 * reaches the sign-out button.
 */

/** A whole list as the one page the endpoint answers with. */
const onePage = <T>(items: T[]) => ({
  items,
  total: items.length,
  limit: 200,
  offset: 0,
  has_more: false,
});

/**
 * What the module step offers: enough rows for the wizard to be taller than a
 * phone, so the first row can be scrolled into the corner the pair occupies
 * at the top of the page.
 */
const offered = [
  ["recipes", "Recipes", "Cook from what you have", "ChefHat"],
  [
    "equipment",
    "Equipment Tracking",
    "Track IT assets and equipment.",
    "Monitor",
  ],
  ["rentals", "Rentals", "Hand equipment out and take it back.", "Calendar"],
  [
    "warehouse",
    "Warehouse",
    "Receive, issue, move and count stock.",
    "Warehouse",
  ],
  ["maker", "Production", "Turn components into a finished thing", "Hammer"],
  ["purchase_orders", "Purchase Orders", "Order from suppliers.", "Clipboard"],
  [
    "printing",
    "Label Printing",
    "Print labels for products and places.",
    "Printer",
  ],
  ["stock_takes", "Stock Takes", "Count what is on the shelves.", "ListChecks"],
  ["partners", "Partners", "Suppliers and customers.", "Users"],
  ["shopping_lists", "Shopping Lists", "What to buy next.", "ShoppingCart"],
  ["vision", "Photo Recognition", "Read a label off a photo.", "Camera"],
  ["stats", "Statistics", "Consumption and waste analysis.", "ChartBar"],
].map(([name, display_name, description, icon]) => ({
  name,
  display_name,
  description,
  icon,
  is_always_on: false,
}));

// Three profiles and the one-module card: as many cards as the real first-run
// screen carries, so the wizard is taller than the phone.
const profiles = [
  {
    id: "food_home",
    name: "Food & Home",
    description: "Track what is in the fridge and what you can cook.",
    default_modules: ["items"],
    suggested_modules: ["recipes"],
  },
  {
    id: "equipment_wms",
    name: "Equipment & Warehouse",
    description: "Track IT assets and equipment with warehouse procurement.",
    default_modules: ["items"],
    suggested_modules: offered.map((module) => module.name),
  },
  {
    id: "clean_core",
    name: "Custom",
    description: "No industry preset — a neutral base you shape yourself.",
    default_modules: ["items"],
  },
];

const catalogue = [
  {
    name: "items",
    display_name: "Inventory",
    description: "The things you have",
    icon: "Box",
    is_always_on: true,
  },
  ...offered,
];

/** The wizard as a fresh organization sees it, without touching the stack. */
async function mockWizard(page: Page) {
  // Matched on the path: the reader asks for the list a page at a time,
  // so the address carries `limit` and `offset`.
  await page.route(
    (url) => url.pathname === "/api/v1/profiles",
    (route) => route.fulfill({ json: onePage(profiles) }),
  );
  await page.route("**/api/v1/organizations/my", (route) =>
    route.fulfill({ json: { id: "org-e2e", onboarding_completed: false } }),
  );
  await page.route(
    (url) => url.pathname === "/api/v1/modules/available",
    (route) => route.fulfill({ json: onePage(catalogue) }),
  );
  await page.route("**/api/v1/modules/my", (route) =>
    route.fulfill({ json: ["items"] }),
  );
}

/**
 * The pair and the wordmark are boxes in the page's flow: the header follows
 * the exit row. Both are measured as boxes, because whether one covers the
 * other is not a class anyone can point at.
 */
async function expectWordmarkClearOfTheStrip(page: Page) {
  await page.evaluate(() => window.scrollTo(0, 0));
  const wordmark = (await page
    .getByText("Inventari", { exact: true })
    .boundingBox())!;
  const strip = [
    (await page.getByRole("button", { name: /^EN, Language/ }).boundingBox())!,
    (await page.getByRole("button", { name: /sign out/i }).boundingBox())!,
  ];
  const left = Math.min(...strip.map((b) => b.x));
  const top = Math.min(...strip.map((b) => b.y));
  const right = Math.max(...strip.map((b) => b.x + b.width));
  const bottom = Math.max(...strip.map((b) => b.y + b.height));
  const overlap =
    wordmark.x < right &&
    wordmark.x + wordmark.width > left &&
    wordmark.y < bottom &&
    wordmark.y + wordmark.height > top;
  expect(overlap).toBe(false);
}

async function expectInsideTheScreen(
  page: Page,
  button: import("@playwright/test").Locator,
) {
  // Under mobile emulation `innerWidth` grows with the overflowing content,
  // so the width the page was asked to fit in is the one to compare against.
  const width = await page.evaluate(() =>
    Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
  );
  expect(width).toBeLessThanOrEqual(360);

  const box = await button.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(360);
}

/**
 * The exit pair must not share a point with the content it stands above.
 *
 * A pair positioned against the viewport while the page scrolls under it lies
 * across whichever row is in its corner, with the row's words showing through
 * and a live sign-out under the thumb. The stops walk the page: the top, the
 * one that puts the first row in that corner, the 330 px of the report and
 * the bottom. Rectangles come from the browser because JSDOM answers zeroes.
 */
async function expectExitPairClearOfContent(page: Page, content: string) {
  await page.evaluate(() => window.scrollTo(0, 0));
  const first = await page.locator(content).first().boundingBox();
  const scrollable = await page.evaluate(
    () => document.documentElement.scrollHeight - window.innerHeight,
  );
  const limit = Math.max(scrollable, 0);
  const stops = [0, (first?.y ?? 0) - 20, 330, scrollable].map((stop) =>
    Math.min(Math.max(stop, 0), limit),
  );
  for (const stop of stops) {
    await page.evaluate((top) => window.scrollTo(0, top), stop);
    const overlaps = await page.evaluate((selector) => {
      const exits = [...document.querySelectorAll("button")].filter(
        (button) =>
          /sign out/i.test(button.textContent ?? "") ||
          /language/i.test(button.getAttribute("aria-label") ?? ""),
      );
      const touches = (a: DOMRect, b: DOMRect) =>
        a.left < b.right &&
        a.right > b.left &&
        a.top < b.bottom &&
        a.bottom > b.top;
      return [...document.querySelectorAll(selector)].flatMap((element) => {
        const box = element.getBoundingClientRect();
        return exits
          .filter((exit) => touches(exit.getBoundingClientRect(), box))
          .map((exit) => ({
            content: (element.textContent ?? "").trim().slice(0, 48),
            exit: (exit.textContent ?? "").trim() || "language",
          }));
      });
    }, content);
    expect(
      overlaps,
      `content shares a point with an exit control at scroll ${stop}`,
    ).toEqual([]);
  }
}

test.describe("Onboarding — phone width", () => {
  test.use({ viewport: { width: 360, height: 844 } });

  test.beforeEach(async ({ page, authenticatedPage }) => {
    void authenticatedPage;
    await mockWizard(page);
  });

  test("the first step keeps its primary button on the screen", async ({
    page,
  }) => {
    await page.goto("/onboarding");

    // The primary button only becomes "Continue" once a mode is chosen —
    // before that it is the disabled "Get started".
    await page.getByRole("button", { name: /Food & Home/i }).click();
    const next = page.getByRole("button", { name: /continue/i });
    await expect(next).toBeVisible({ timeout: 15000 });
    await expectInsideTheScreen(page, next);
    await expectWordmarkClearOfTheStrip(page);
  });

  test("the second step keeps its primary button on the screen", async ({
    page,
  }) => {
    await page.goto("/onboarding");

    await page.getByRole("button", { name: /Food & Home/i }).click();
    await page.getByRole("button", { name: /continue/i }).click();

    const start = page.getByRole("button", { name: /get started/i });
    await expect(start).toBeVisible({ timeout: 15000 });
    await expectInsideTheScreen(page, start);
    await expectWordmarkClearOfTheStrip(page);
  });
});

for (const width of [360, 390]) {
  test.describe(`Onboarding — the exit pair at ${width} px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test.beforeEach(async ({ page, authenticatedPage }) => {
      void authenticatedPage;
      await mockWizard(page);
    });

    test("the work-mode cards never pass under the language and sign-out controls", async ({
      page,
    }) => {
      await page.goto("/onboarding");
      await expect(
        page.getByRole("button", { name: /Equipment & Warehouse/i }),
      ).toBeVisible({ timeout: 15000 });

      await expectExitPairClearOfContent(page, "button[aria-pressed]");
    });

    test("the module rows never pass under the language and sign-out controls", async ({
      page,
    }) => {
      await page.goto("/onboarding");
      await page
        .getByRole("button", { name: /Equipment & Warehouse/i })
        .click();
      await page.getByRole("button", { name: /continue/i }).click();

      const row = page.locator('label[for^="onboarding-module-"]').first();
      await expect(row).toBeVisible({ timeout: 15000 });

      await expectExitPairClearOfContent(
        page,
        'label[for^="onboarding-module-"]',
      );
    });

    test("a tap on a module row never signs the person out", async ({
      page,
    }) => {
      await page.goto("/onboarding");
      await page
        .getByRole("button", { name: /Equipment & Warehouse/i })
        .click();
      await page.getByRole("button", { name: /continue/i }).click();

      const row = page.locator('label[for^="onboarding-module-"]').first();
      await expect(row).toBeVisible({ timeout: 15000 });

      // The row's first line sits where the pair occupies the corner at the
      // top of the page: the position the report was taken from.
      const box = (await row.boundingBox())!;
      await page.evaluate((top) => window.scrollBy(0, top - 20), box.y);
      const placed = (await row.boundingBox())!;
      expect(placed.y).toBeLessThanOrEqual(40);

      let signedOut = false;
      await page.route("**/api/v1/auth/logout", (route) => {
        signedOut = true;
        return route.fulfill({ status: 204, body: "" });
      });

      const checkbox = row.getByRole("checkbox");
      const wasOn = await checkbox.isChecked();
      // A tap on the row's words focuses the box, and the browser then scrolls
      // a control it finds inside the root's top scroll padding. There is no
      // bar over this screen, so the row must stay where the thumb left it.
      const scrollBeforeTap = await page.evaluate(() => window.scrollY);
      await page.mouse.click(placed.x + placed.width - 16, 40);

      await expect(checkbox).toBeChecked({ checked: !wasOn });
      expect(await page.evaluate(() => window.scrollY)).toBe(scrollBeforeTap);
      expect(signedOut).toBe(false);
      await expect(page).toHaveURL(/\/onboarding/);
    });
  });
}
