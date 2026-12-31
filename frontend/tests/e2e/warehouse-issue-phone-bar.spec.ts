import { type Locator, type Page } from "@playwright/test";
import { test, expect } from "./fixtures/auth";

/**
 * Issue goods on a phone: the pinned action bar keeps the camera and the name
 * search in reach, and must not stop a field or a button from being scrolled
 * clear of it. Measured at 390 px in a real viewport — JSDOM has no layout.
 */
test.use({ viewport: { width: 390, height: 844 } });

/** The bar of a form with nothing listed: the camera's row, in its card. */
function footer(page: Page): Locator {
  return page
    .getByRole("button", { name: "Scan", exact: true })
    .locator("xpath=../..");
}

async function endsAboveBar(page: Page, control: Locator): Promise<boolean> {
  const bar = await footer(page).boundingBox();
  const box = await control.boundingBox();
  return Boolean(bar && box && box.y + box.height <= bar.y);
}

test("a fresh form offers the camera and the name search without scrolling", async ({
  page,
  authenticatedPage,
}) => {
  void authenticatedPage;
  await page.goto("/warehouse/issue");
  const scan = page.getByRole("button", { name: "Scan", exact: true });
  await expect(scan).toBeInViewport({ ratio: 1, timeout: 15000 });

  await page.getByRole("button", { name: "Enter a name" }).click();

  const search = page.getByRole("textbox", { name: "Scan or type a name" });
  await expect(search).toBeFocused();
  await expect
    .poll(() => endsAboveBar(page, search), {
      message: "the product search ends above the pinned action bar",
    })
    .toBe(true);
});

test("the product search can be scrolled clear of the action bar", async ({
  page,
  authenticatedPage,
}) => {
  void authenticatedPage;
  await page.goto("/warehouse/issue");
  const search = page.getByRole("textbox", { name: "Scan or type a name" });
  await expect(search).toBeVisible({ timeout: 15000 });

  await search.evaluate((element) => {
    element.scrollIntoView({ block: "nearest" });
  });

  await expect
    .poll(() => endsAboveBar(page, search), {
      message: "the product search ends above the pinned action bar",
    })
    .toBe(true);
});

test("the new-customer form opens with Add customer clear of the action bar", async ({
  page,
  authenticatedPage,
}) => {
  void authenticatedPage;
  await page.goto("/warehouse/issue");
  await page.getByRole("combobox", { name: /Customer/ }).click();
  // Type a name first: the create door with an empty query is offered only
  // when the customer register is empty, and other specs leave customers
  // behind. A typed query offers it whatever the register holds.
  await page
    .getByRole("combobox", { name: "Search customers" })
    .fill("Nowy klient na telefonie");
  await page.getByRole("button", { name: /Create new customer/ }).click();

  const add = page.getByRole("button", { name: "Add customer" });
  await expect(add).toBeVisible({ timeout: 15000 });

  await expect
    .poll(() => endsAboveBar(page, add), {
      message: "the Add customer button ends above the pinned action bar",
    })
    .toBe(true);
});
