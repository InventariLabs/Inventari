import { type Page } from "@playwright/test";
import { test, expect } from "./fixtures/camera";
import { startSeed, type SeededProduct } from "./helpers/receive-seed";
import {
  arrivedField,
  chooseLocation,
  choosePartner,
  session,
} from "./helpers/receive-screen";

/**
 * Receiving from the code on a supplier's label: the GTIN finds the product,
 * the lot and the date are filled in, the person confirms. Each walk ends on
 * the receipt the API holds, since a field that looked filled and was not
 * booked would be the same as not reading the code.
 */

const GS = "\x1d";
/** The end of a year well ahead, as a label writes it and as the API does. */
const YEAR = String(new Date().getFullYear() + 3);
const YYMMDD = `${YEAR.slice(2)}1231`;
const ISO = `${YEAR}-12-31`;

/** A lot followed by another element: only the separator tells them apart. */
function elements(product: SeededProduct, lot: string): string {
  return `010${product.barcode}10${lot}${GS}17${YYMMDD}`;
}

async function receiptLines(page: Page, token: string) {
  const id = new URL(page.url()).pathname.split("/").pop()!;
  const response = await page.request.get(`/api/v1/warehouse/documents/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return (await response.json()).lines;
}

test.describe("camera", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  // Camera reads are measured in Chromium only; see scan-camera.spec.ts.
  test.skip(
    ({ browserName }) => browserName === "webkit",
    "Linux WebKit stalls the fake camera's video",
  );

  test("a GS1-128 adds the product with its lot and date on the phone", async ({
    page,
    camera,
    playwright,
    baseURL,
  }, testInfo) => {
    const seed = await startSeed({ playwright }, baseURL, testInfo);
    const shelf = await seed.shelf("Shelf");
    const supplier = await seed.partner("Supplier", "SUPPLIER");
    const flour = await seed.product("Flour");

    await page.goto("/warehouse/receive");
    await choosePartner(page, supplier.name);
    await chooseLocation(page, shelf.name);
    await page.getByRole("button", { name: "Scan", exact: true }).click();
    await expect(page.locator("#qr-reader video")).toBeVisible({
      timeout: 15000,
    });
    await camera.showGs1128(elements(flour, "GS-7"));

    await expect(page.getByRole("textbox", { name: "Lot" })).toHaveValue(
      "GS-7",
      { timeout: 20000 },
    );
    await expect(page.getByRole("combobox", { name: "Expiry" })).toContainText(
      YEAR,
    );
    await camera.hide();

    await page
      .getByRole("button", { name: "Receive one product at a time" })
      .click();
    await expect(page).toHaveURL(/\/warehouse\/documents\/[^/]+#receive/);
    expect(await receiptLines(page, seed.token)).toMatchObject([
      {
        product_template_id: flour.id,
        batch_number: "GS-7",
        expiry_date: ISO,
      },
    ]);
  });

  test("a DataMatrix read in the session puts its lot and date on the card to confirm", async ({
    page,
    camera,
    playwright,
    baseURL,
  }, testInfo) => {
    const seed = await startSeed({ playwright }, baseURL, testInfo);
    const shelf = await seed.shelf("Shelf");
    const supplier = await seed.partner("Supplier", "SUPPLIER");
    const yeast = await seed.product("Yeast");
    const order = await seed.order(supplier, [{ product: yeast, quantity: 1 }]);

    await page.goto(`/warehouse/receive?order=${order.id}`);
    await chooseLocation(page, shelf.name);
    await page
      .getByRole("button", { name: "Receive one product at a time" })
      .click();
    await session(page)
      .getByRole("button", { name: "Scan", exact: true })
      .click();
    await expect(page.locator("#qr-reader video")).toBeVisible({
      timeout: 15000,
    });
    await camera.showGs1DataMatrix(elements(yeast, "DM-7"));

    const card = session(page);
    await expect(card.getByRole("textbox", { name: "Lot" })).toHaveValue(
      "DM-7",
      { timeout: 20000 },
    );
    await expect(
      card.getByRole("combobox", { name: "Expiry date" }),
    ).toContainText(YEAR);
    // Nothing is booked until the person says so.
    expect(await seed.onHand(yeast, shelf)).toBe(0);
    await card.getByRole("button", { name: "Close", pressed: true }).click();
    await card
      .getByRole("button", { name: "Correct, finish receiving" })
      .click();

    await expect(
      card.getByRole("heading", { name: "Received 1 line" }),
    ).toBeVisible({ timeout: 15000 });
    expect(await seed.onHand(yeast, shelf)).toBe(1);
    expect(await receiptLines(page, seed.token)).toMatchObject([
      { batch_number: "DM-7", expiry_date: ISO },
    ]);
  });
});

test.describe("scan field", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("a Digital Link fills the row's product, lot and date, and posts them", async ({
    page,
    playwright,
    baseURL,
    authenticatedPage: _auth,
  }, testInfo) => {
    const seed = await startSeed({ playwright }, baseURL, testInfo);
    const shelf = await seed.shelf("Shelf");
    const supplier = await seed.partner("Supplier", "SUPPLIER");
    const oil = await seed.product("Oil");

    await page.goto("/warehouse/receive");
    await choosePartner(page, supplier.name);
    await chooseLocation(page, shelf.name);
    const scan = page.getByRole("combobox", {
      name: "Scan or search a product",
    });
    await scan.fill(
      `https://example.com/01/0${oil.barcode}/10/DL-7?17=${YYMMDD}`,
    );
    await scan.press("Enter");

    await expect(arrivedField(page, oil.name)).toHaveValue("1");
    await expect(page.getByRole("textbox", { name: "Lot" })).toHaveValue(
      "DL-7",
    );
    await expect(page.getByRole("combobox", { name: "Expiry" })).toContainText(
      YEAR,
    );
    await page.getByRole("button", { name: "Receive into stock" }).click();

    await expect(
      page.getByRole("heading", { name: "Received 1 line" }),
    ).toBeVisible({ timeout: 15000 });
    expect(await seed.onHand(oil, shelf)).toBe(1);
    expect(await seed.documentLinkedFrom(page)).toMatchObject({
      lines: [{ batch_number: "DL-7", expiry_date: ISO }],
    });
  });
});
