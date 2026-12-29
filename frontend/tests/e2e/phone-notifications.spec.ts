import type { APIRequestContext, Locator } from "@playwright/test";
import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * On a phone a notification covers neither the title of the screen nor its
 * main actions.
 *
 * The product screen has both: the name at the top and the bar with "Add 1" at
 * the bottom, and each press of "Add 1" raises a notification with Undo. Only a
 * real browser lays these out, so the boxes are measured here.
 */

test.use({ viewport: { width: 390, height: 844 } });

/** A product with stock on a shelf; its screen has "Add 1". */
async function seedProduct(request: APIRequestContext) {
  const api = new ApiHelper(request);
  const { access_token: token } = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const name = `E2E-Phone-Toast-${crypto.randomUUID().slice(0, 8)}`;
  const template = await api.createProductTemplate(token, { name });
  const shelf = await api.createStorage(token, { name: `${name}-Shelf` });
  const { item_id: itemId } = await api.seedStock(token, {
    product_template_id: template.id,
    product_template_name: name,
    location_id: shelf.id,
    quantity: 5,
  });
  return { name, itemId };
}

/** The box once the slide-in has ended: two equal readings in a row. */
async function settledBox(locator: Locator) {
  let previous = "";
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await locator.boundingBox());
        const settled = now === previous;
        previous = now;
        return settled;
      },
      { intervals: [500] },
    )
    .toBe(true);
  return (await locator.boundingBox())!;
}

test("a notification stands clear of the product's name and its actions", async ({
  page,
  authenticatedPage,
  request,
}) => {
  const { name, itemId } = await seedProduct(request);

  await page.goto(`/inventory/items/${itemId}`);
  const title = page.getByRole("heading", { name, level: 1 });
  const bar = page.getByTestId("action-bar");
  const addOne = page.getByRole("button", { name: /^Add 1 \S+$/ });
  const toasts = page.locator("[data-sonner-toast][data-mounted='true']");

  // Twice, as two notifications in a row stack.
  await addOne.click();
  await expect(toasts).toHaveCount(1);
  await addOne.click();
  await expect(toasts).toHaveCount(2);

  for (const toast of await toasts.all()) {
    const box = await settledBox(toast);
    const titleBox = (await title.boundingBox())!;
    const barBox = (await bar.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
    expect(box.y + box.height).toBeLessThanOrEqual(barBox.y);
  }
  await expect(
    toasts.first().getByRole("button", { name: "Undo" }),
  ).toBeInViewport();
});

test("an opened stack of notifications leaves the manual code entry free", async ({
  page,
  authenticatedPage,
  request,
}) => {
  const { itemId } = await seedProduct(request);
  await page.goto(`/inventory/items/${itemId}`);
  const addOne = page.getByRole("button", { name: /^Add 1 \S+$/ });
  const toasts = page.locator("[data-sonner-toast][data-mounted='true']");
  for (const count of [1, 2, 3]) {
    await addOne.click();
    await expect(toasts).toHaveCount(count);
  }

  // Moved inside the app, so the notifications come along. The browser has
  // no camera, so the scan screen offers typing the code.
  await page.evaluate(() => {
    window.history.pushState({}, "", "/inventory/scan");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  const field = page.getByTestId("manual-barcode-input");
  await expect(field).toBeVisible();
  // A pointer on the stack opens it out and holds the countdown.
  await toasts.first().hover();
  await expect(toasts.first()).toHaveAttribute("data-expanded", "true");

  const controls = [field, page.getByRole("button", { name: "Try again" })];
  for (const toast of await toasts.all()) {
    const box = await settledBox(toast);
    for (const control of controls) {
      const target = (await control.boundingBox())!;
      const apart =
        box.y >= target.y + target.height || box.y + box.height <= target.y;
      expect(apart).toBe(true);
    }
  }
});
