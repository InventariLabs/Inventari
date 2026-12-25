import { expect, test } from "@playwright/test";

/**
 * The column headings of the offer on the customer's order page. From `lg` up
 * the offer is a table with narrow columns, and a heading wider than its column
 * breaks inside a word. Only a browser lays that out. The page is served
 * through a route: the headings need a live link's shape, not its records.
 */
const LIVE_PAGE = {
  status: "live",
  seller: { name: "Seller", phone: null, email: null, theme: {} },
  content: {
    customer_name: "Corner Cafe",
    is_consumer: false,
    can_email: true,
    delivery_address: null,
    currency: "EUR",
    products: [
      {
        product_id: "p-1",
        name: "Jam",
        category: null,
        category_code: null,
        unit: "pcs",
        net_price: "13.05",
        gross_price: "14.09",
        min_quantity: null,
        breaks: [],
        in_stock: true,
        free_quantity: null,
        available_from: null,
      },
    ],
    today: "2026-11-28",
    earliest_day: "2026-11-30",
    latest_day: "2026-12-15",
    cutoff_hour: 12,
    delivery_days: [0, 1, 2, 3, 4],
    orders: [],
    last_order: null,
  },
};

// The narrowest width that draws the table, and one past the page's full width.
const WIDTHS = [1024, 1920];

for (const language of ["en", "pl", "de", "fr", "es", "pt"]) {
  test(`no column heading of the offer breaks inside a word (${language})`, async ({
    page,
  }) => {
    await page.addInitScript((chosen) => {
      localStorage.setItem("i18nextLng", chosen);
    }, language);
    await page.route("**/public/order-link/page", (route) =>
      route.fulfill({ json: LIVE_PAGE }),
    );
    await page.goto("/public/order#token");
    const headings = page.locator("form [aria-hidden].uppercase > span");

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await expect(headings).toHaveCount(5);
      await expect(headings.first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const broken = await headings.evaluateAll((cells) =>
        cells.flatMap((cell) => {
          const text = cell.firstChild as Text;
          const range = document.createRange();
          return [...text.data.matchAll(/\S+/g)]
            .filter((word) => {
              range.setStart(text, word.index);
              range.setEnd(text, word.index + word[0].length);
              return range.getClientRects().length > 1;
            })
            .map((word) => word[0]);
        }),
      );
      expect(broken, `at ${width} px`).toEqual([]);
    }
  });
}
