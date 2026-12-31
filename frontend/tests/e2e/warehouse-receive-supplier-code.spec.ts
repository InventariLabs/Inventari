import { type Page } from "@playwright/test";
import { test, expect } from "./fixtures/camera";
import { startSeed, type SeededProduct } from "./helpers/receive-seed";
import {
  arrivedField,
  chooseLocation,
  choosePartner,
  countField,
  session,
  startCounting,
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

/** The product's goods by the carton: indicator digit 1 before its number. */
function cartonOf(product: SeededProduct): string {
  const body = `1${product.barcode.slice(0, 12)}`;
  const sum = [...body]
    .reverse()
    .reduce((total, digit, at) => total + Number(digit) * (at % 2 ? 1 : 3), 0);
  return body + ((10 - (sum % 10)) % 10);
}

/** How many products carry *code*, as the catalogue search answers. */
async function productsUnder(page: Page, token: string, code: string) {
  const response = await page.request.get("/api/v1/warehouse/product-search", {
    params: { q: code },
    headers: { Authorization: `Bearer ${token}` },
  });
  return (await response.json()).length;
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
    // The phone's sheets and full-screen camera are not drawn on a desktop, so
    // resizing to measure them would close them.
    measureDialogs: false,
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
    await page.getByRole("button", { name: "Finish", exact: true }).click();

    await startCounting(page);
    await countField(page, flour.name).fill("1");
    await session(page)
      .getByRole("button", { name: "Correct, finish receiving" })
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

  test("a DataMatrix read in the session asks to confirm its lot and date before counting it", async ({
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
    await startCounting(page);
    await session(page)
      .getByRole("button", { name: "Scan", exact: true })
      .click();
    await expect(page.locator("#qr-reader video")).toBeVisible({
      timeout: 15000,
    });
    await camera.showGs1DataMatrix(elements(yeast, "DM-7"));

    // The scan makes the receipt, and the session asks about the lot before
    // it counts the piece.
    const question = page.getByRole("dialog", { name: "Lot and expiry" });
    await expect(question.getByRole("textbox", { name: "Lot" })).toHaveValue(
      "DM-7",
      { timeout: 20000 },
    );
    await expect(
      question.getByRole("combobox", { name: "Expiry date" }),
    ).toContainText(YEAR);
    // Nothing is booked until the person says so.
    expect(await seed.onHand(yeast, shelf)).toBe(0);
    await question.getByRole("button", { name: "Receive" }).click();

    const card = session(page);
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
    await expect(page.getByRole("combobox", { name: "Expiry" })).toHaveValue(
      new RegExp(YEAR),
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

  test("a carton's code is no barcode: the product is picked, the count typed", async ({
    page,
    playwright,
    baseURL,
    authenticatedPage: _auth,
  }, testInfo) => {
    const seed = await startSeed({ playwright }, baseURL, testInfo);
    const shelf = await seed.shelf("Shelf");
    const supplier = await seed.partner("Supplier", "SUPPLIER");
    const rice = await seed.product("Rice");
    const carton = cartonOf(rice);

    await page.goto("/warehouse/receive");
    await choosePartner(page, supplier.name);
    await chooseLocation(page, shelf.name);
    const scan = page.getByRole("combobox", {
      name: "Scan or search a product",
    });
    await scan.fill(`(01)${carton}(10)CT-7(17)${YYMMDD}`);
    await scan.press("Enter");

    await expect(page.getByText(`${carton} is a carton code`)).toBeVisible();
    await expect(scan).toHaveValue("");
    await scan.fill(rice.name);
    await page.getByRole("option", { name: rice.name }).click();

    await expect(arrivedField(page, rice.name)).toHaveValue("");
    await expect(page.getByRole("textbox", { name: "Lot" })).toHaveValue(
      "CT-7",
    );
    await arrivedField(page, rice.name).fill("24");
    await page.getByRole("button", { name: "Receive into stock" }).click();

    await expect(
      page.getByRole("heading", { name: "Received 1 line" }),
    ).toBeVisible({ timeout: 15000 });
    expect(await seed.onHand(rice, shelf)).toBe(24);
    expect(await seed.documentLinkedFrom(page)).toMatchObject({
      lines: [{ batch_number: "CT-7", expiry_date: ISO }],
    });
    expect(await productsUnder(page, seed.token, carton)).toBe(0);
  });
});

test.describe("session", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("a carton's code asks which line it is of, and keeps its lot and date", async ({
    page,
    playwright,
    baseURL,
    authenticatedPage: _auth,
  }, testInfo) => {
    const seed = await startSeed({ playwright }, baseURL, testInfo);
    const shelf = await seed.shelf("Shelf");
    const supplier = await seed.partner("Supplier", "SUPPLIER");
    const tea = await seed.product("Tea");
    const order = await seed.order(supplier, [{ product: tea, quantity: 24 }]);

    await page.goto(`/warehouse/receive?order=${order.id}`);
    await chooseLocation(page, shelf.name);
    await startCounting(page);
    const field = session(page).getByRole("textbox", {
      name: "Scan any product",
    });
    await field.fill(`(01)${cartonOf(tea)}(10)CT-8(17)${YYMMDD}`);
    await field.press("Enter");

    const sheet = page.getByRole("dialog", { name: "Carton code" });
    await expect(sheet.getByRole("textbox", { name: "Lot" })).toHaveValue(
      "CT-8",
    );
    await sheet.getByRole("button", { name: tea.name }).click();
    const count = page.getByRole("dialog", {
      name: "Record received quantity",
    });
    await count.getByLabel("Final received quantity").fill("24");
    expect(await seed.onHand(tea, shelf)).toBe(0);
    await count.getByRole("button", { name: "Confirm" }).click();

    await expect(
      session(page).getByRole("heading", { name: "Received 1 line" }),
    ).toBeVisible({ timeout: 15000 });
    expect(await seed.onHand(tea, shelf)).toBe(24);
    expect(await receiptLines(page, seed.token)).toMatchObject([
      { batch_number: "CT-8", expiry_date: ISO },
    ]);
  });
});
