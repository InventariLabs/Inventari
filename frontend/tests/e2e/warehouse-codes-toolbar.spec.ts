import type { Locator } from "@playwright/test";
import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * The toolbar of Codes and labels is one line of controls: the search field,
 * the place picker and the print button share a top and a height. A phone
 * stacks them, and each keeps the same height.
 */

const boxOf = async (control: Locator) => {
  await expect(control).toBeVisible();
  const box = await control.boundingBox();
  return { top: Math.round(box!.y), height: Math.round(box!.height) };
};

test.beforeAll(async ({ playwright, baseURL }, testInfo) => {
  const ctx = await playwright.request.newContext({ baseURL });
  const api = new ApiHelper(ctx);
  const { access_token } = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
  await api.enableAllModules(access_token);
  // The print button needs a place to list.
  await api.createStorageIdempotent(access_token, {
    name: `E2E-Toolbar-WH-w${testInfo.workerIndex}`,
  });
  await ctx.dispose();
});

test("search, place picker and print button stand level", async ({
  page,
  authenticatedPage,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/warehouse/location-settings");
  const controls = [
    page.getByTestId("list-search-input"),
    page.getByRole("combobox", { name: "Location" }),
    page.getByRole("button", { name: "Print labels for this list" }),
  ];

  await expect(async () => {
    const [search, picker, print] = await Promise.all(controls.map(boxOf));
    expect(picker).toEqual(search);
    expect(print).toEqual(search);
  }).toPass();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(async () => {
    const [search, picker, print] = await Promise.all(controls.map(boxOf));
    expect(picker.height).toBe(search.height);
    expect(print.height).toBe(search.height);
    expect(picker.top).toBeGreaterThanOrEqual(search.top + search.height);
    expect(print.top).toBeGreaterThanOrEqual(picker.top + picker.height);
  }).toPass();
});
