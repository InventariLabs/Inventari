import type { APIRequestContext, Page } from "@playwright/test";

import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

// Where orders ship from is one setting of the organization and each journey
// points it at its own shelf, so they take turns.
test.describe.configure({ mode: "default" });

/** A shelf holding 10 of a product, a customer, and orders shipping from there. */
async function seedShop(request: APIRequestContext) {
  const uid = `${Date.now().toString(36)}-${test.info().workerIndex}`;
  const productName = `E2E-Sale-Item-${uid}`;
  const customerName = `E2E-Sale-Customer-${uid}`;
  const api = new ApiHelper(request);
  const { access_token: token } = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const storage = await api.createStorage(token, {
    name: `E2E-Sale-Shelf-${uid}`,
  });
  await api.createItem(token, {
    name: productName,
    quantity: 10,
    unit: "pcs",
    location_id: storage.id,
  });
  const customer = await api.createPartner(token, {
    name: customerName,
    type: "CUSTOMER",
    // A customer with no tax id has to be a private person, or the order
    // cannot be confirmed.
    is_consumer: true,
  });
  const shipFrom = await request.put("/api/v1/sales/settings", {
    headers: { Authorization: `Bearer ${token}` },
    data: { dispatch_location_id: storage.id },
  });
  expect(shipFrom.ok()).toBeTruthy();
  return { api, token, productName, customerName, customerId: customer.id };
}

/** Types the product's base price on the price list. */
async function setPrice(page: Page, productName: string, price: string) {
  await page.goto("/sales/prices");
  // The answer to the search redraws the table, and a price typed into the
  // old one is lost with it.
  const found = page.waitForResponse((response) =>
    response.url().includes(`q=${productName}`),
  );
  await page
    .getByRole("searchbox", { name: "Search products" })
    .fill(productName);
  await found;
  const field = page.getByRole("textbox", { name: `Price of ${productName}` });
  await field.fill(price);
  await field.press("Enter");
  await expect(page.getByText(`Price of ${productName} saved`)).toBeVisible();
}

/** Picks a record in a form's search field, by typing its name. */
async function pick(page: Page, field: string, name: string) {
  await page.getByRole("combobox", { name: field, exact: true }).click();
  const sheet = page.getByRole("dialog").last();
  await sheet.getByRole("combobox").fill(name);
  await sheet.getByRole("option", { name }).first().click();
  await expect(sheet).toBeHidden();
}

/** The product's row in the inventory shows how many are left. */
async function expectStock(page: Page, productName: string, quantity: number) {
  await page.goto(`/inventory/items?search=${productName}`);
  await expect(
    page
      .getByTestId("item-row")
      .filter({ hasText: productName })
      .getByRole("cell", { name: new RegExp(`^${quantity}\\s*pcs`) }),
  ).toBeVisible();
}

test.describe("Sales — from a price to the stock that left", () => {
  test("a priced product is ordered and handed over, and the stock goes down", async ({
    page,
    authenticatedPage,
    request,
  }) => {
    const { productName, customerName } = await seedShop(request);
    await setPrice(page, productName, "12.50");

    await page.goto("/sales/orders/new");
    await pick(page, "Customer", customerName);
    await pick(page, "Product", productName);
    await page.getByRole("textbox", { name: "Quantity" }).fill("3");
    await page
      .getByRole("combobox", { name: "Collected or delivered?" })
      .selectOption({ label: "Pickup in person" });
    await page.getByRole("button", { name: "Save and confirm" }).click();
    await expect(page).toHaveURL(/\/sales\/orders\/[0-9a-f-]{36}$/);
    // The order took the price set on the price list: 3 × 12.50.
    await expect(page.getByText(/37\.50/).first()).toBeVisible();

    await page.getByRole("button", { name: "Hand over for pickup" }).click();
    await expect(page.getByText(/picked up 3 pcs/)).toBeVisible();

    await expectStock(page, productName, 7);
  });
});

test.describe("Sales — correcting a price on the price list", () => {
  test("a price typed after Tab or a click replaces the old one, and Undo brings it back", async ({
    page,
    authenticatedPage,
    request,
  }) => {
    const { productName } = await seedShop(request);
    await setPrice(page, productName, "8.90");
    const field = page.getByRole("textbox", {
      name: `Price of ${productName}`,
    });
    await expect(field).toHaveValue(/^\D*8\.90\D*$/);

    await field.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(field).toBeFocused();
    await page.keyboard.type("9");
    await page.keyboard.press("Enter");
    const saved = page
      .getByRole("listitem")
      .filter({ hasText: /9\.00.*\(was .*8\.90/ });
    await expect(saved).toBeVisible();
    await saved.getByRole("button", { name: "Undo" }).click();
    await expect(field).toHaveValue(/^\D*8\.90\D*$/);

    await field.click();
    await page.keyboard.type("7");
    await page.keyboard.press("Enter");
    await expect(field).toHaveValue(/^\D*7\.00\D*$/);
  });
});

test.describe("Order by link — from the customer's page to a confirmed order", () => {
  test("an order sent without an account arrives and is accepted", async ({
    page,
    authenticatedPage,
    request,
    browser,
  }) => {
    const { api, token, productName, customerName, customerId } =
      await seedShop(request);
    await api.toggleModule(token, "order_link", true);
    await setPrice(page, productName, "8.00");

    await page.goto(`/partners/${customerId}?tab=order_link`);
    const issued = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith(`/order-link/partners/${customerId}/link`),
    );
    await page.getByRole("button", { name: "Issue and copy" }).click();
    const link = new URL(
      ((await (await issued).json()) as { url: string }).url,
    );

    // A context of its own: the customer has no session here.
    const visitor = await browser.newContext();
    const shop = await visitor.newPage();
    await shop.goto(`${link.pathname}${link.hash}`);
    await shop.getByLabel(`Quantity: ${productName}`).fill("2");
    // The first day on offer; the list starts with "Choose a day".
    await shop
      .getByRole("combobox", { name: "Wanted day" })
      .selectOption({ index: 1 });
    await shop.getByRole("button", { name: "Send order" }).click();
    await expect(shop.getByText(/^Waiting for confirmation\./)).toBeVisible();

    await page.goto("/sales/orders");
    await page.getByText(customerName).first().click();
    await expect(
      page.getByText("From the customer, through the link"),
    ).toBeVisible();
    await page.getByRole("button", { name: "Confirm and reserve" }).click();
    await expect(page.getByText(/held 2 pcs/)).toBeVisible();

    await shop.reload();
    await expect(shop.getByText(/is confirmed\./)).toBeVisible();
    await visitor.close();
  });
});
