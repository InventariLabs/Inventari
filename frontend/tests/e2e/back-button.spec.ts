import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/auth";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";
import { ApiHelper } from "./helpers/api";

/**
 * The browser's back button, which is how a phone closes a sheet. jsdom has no
 * real history: that the page is still the same one after the press is only
 * seen here.
 */
test.use({ viewport: { width: 390, height: 844 } });

test.describe("Back button on a phone", () => {
  test.beforeAll(async ({ playwright, baseURL }) => {
    const api = new ApiHelper(await playwright.request.newContext({ baseURL }));
    const { access_token } = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    await api.enableAllModules(access_token);
  });

  /** Partners, reached inside the application so that back has a screen. */
  async function openPartners(page: Page) {
    await page.goto("/launcher");
    await page.locator('a[href="/partners"]').first().click();
    await expect(page).toHaveURL(/\/partners$/);
  }

  test("asks before it drops a typed name, then closes only the sheet", async ({
    page,
    authenticatedPage,
  }) => {
    await openPartners(page);
    await page.getByRole("button", { name: "New", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "New partner" });
    const name = sheet.getByRole("textbox", { name: /^Name/ });
    await name.fill("Testing Bakery");
    const question = page.getByRole("alertdialog");

    await page.goBack();
    await expect(question).toBeVisible();
    await expect(page).toHaveURL(/\/partners$/);

    // A second press answers "no".
    await page.goBack();
    await expect(question).toBeHidden();
    await expect(name).toHaveValue("Testing Bakery");

    await page.goBack();
    await question.getByRole("button", { name: "Discard" }).click();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/\/partners$/);

    // With nothing open it is the ordinary back again.
    await page.goBack();
    await expect(page).toHaveURL(/\/launcher$/);
  });

  test("closes the filter sheet and stays on the list", async ({
    page,
    authenticatedPage,
  }) => {
    await openPartners(page);
    await page.getByRole("button", { name: /Filters and sorting/ }).click();
    const sheet = page.getByRole("dialog", { name: "Filters and sorting" });
    await expect(sheet).toBeVisible();

    await page.goBack();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/\/partners$/);
  });

  test("keeps a page loaded by its address under its sheet", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/launcher");
    // A second load: nothing of the application is behind this page.
    await page.goto("/partners");
    await page.getByRole("button", { name: "New", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "New partner" });
    await sheet.getByRole("textbox", { name: /^Name/ }).fill("Testing Bakery");

    await page.goBack();
    const question = page.getByRole("alertdialog");
    await expect(question).toBeVisible();
    await expect(page).toHaveURL(/\/partners$/);
    await question.getByRole("button", { name: "Discard" }).click();
    await expect(sheet).toBeHidden();

    // One press leaves the page, as before the sheet was opened.
    await page.goBack();
    await expect(page).toHaveURL(/\/launcher$/);
  });
});
