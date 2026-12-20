import type { Locator } from "@playwright/test";
import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { pickLocationSettingsPlace } from "./helpers/location-settings";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * The toolbar of Codes and labels is one line of controls: the search field,
 * the place picker and the print button share a top and a height, whatever the
 * chosen place is called and wherever it stands. A phone stacks them, and each
 * keeps the same height.
 */

const boxOf = async (control: Locator) => {
  await expect(control).toBeVisible();
  const box = await control.boundingBox();
  return { top: Math.round(box!.y), height: Math.round(box!.height) };
};

// Longer than the picker's least width and longer than one line of a phone.
const warehouseName = (worker: number) =>
  `E2E-Toolbar-Long-Warehouse-Place-Name-To-Wrap-w${worker}`;
const zoneName = (worker: number) => `E2E-Toolbar-Zone-w${worker}`;

test.beforeAll(async ({ playwright, baseURL }, testInfo) => {
  const ctx = await playwright.request.newContext({ baseURL });
  const api = new ApiHelper(ctx);
  const { access_token } = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
  await api.enableAllModules(access_token);
  const warehouse = await api.createStorageIdempotent(access_token, {
    name: warehouseName(testInfo.workerIndex),
  });
  // A place inside another: the picker names the one it stands in as well.
  // The print button needs a place to list, too.
  await api.createStorageIdempotent(access_token, {
    name: zoneName(testInfo.workerIndex),
    parent_id: warehouse.id,
  });
  await ctx.dispose();
});

test("search, place picker and print button stand level", async ({
  page,
  authenticatedPage,
}, testInfo) => {
  const warehouse = warehouseName(testInfo.workerIndex);
  const zone = zoneName(testInfo.workerIndex);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/warehouse/location-settings");
  const picker = page.getByRole("combobox", { name: "Location" });
  const controls = [
    page.getByTestId("list-search-input"),
    picker,
    page.getByRole("button", { name: "Print labels for this list" }),
  ];
  const expectOneLine = () =>
    expect(async () => {
      const [search, place, print] = await Promise.all(controls.map(boxOf));
      expect(place).toEqual(search);
      expect(print).toEqual(search);
    }).toPass();

  await pickLocationSettingsPlace(page, warehouse);
  await expect(picker).toContainText(warehouse);
  await expectOneLine();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(async () => {
    const [search, place, print] = await Promise.all(controls.map(boxOf));
    expect(place.height).toBe(search.height);
    expect(print.height).toBe(search.height);
    expect(place.top).toBeGreaterThanOrEqual(search.top + search.height);
    expect(print.top).toBeGreaterThanOrEqual(place.top + place.height);
  }).toPass();

  // A zone has nothing under it to print until it holds a place of its own.
  await page.setViewportSize({ width: 1440, height: 900 });
  await pickLocationSettingsPlace(page, `${warehouse} › ${zone}`);
  await expect(picker).toContainText(zone);
  await expect(async () => {
    const [search, place] = await Promise.all(controls.slice(0, 2).map(boxOf));
    expect(place).toEqual(search);
  }).toPass();
});
