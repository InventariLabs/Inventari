import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

test.describe("Scan — barcode & QR code flow", () => {
  let labelShortCode: string;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const api = new ApiHelper(await playwright.request.newContext({ baseURL }));
    const { access_token } = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    labelShortCode = (await api.generateLabels(access_token, 1, "SCAN"))[0]
      .short_code;
  });

  test.beforeEach(async ({ page, authenticatedPage }) => {
    await page.goto("/inventory/scan");
  });

  // A desktop has no camera worth starting by itself; a USB scanner types
  // into the field, so the field has the focus before anyone clicks.
  test("a desktop opens with the camera off and the code field ready", async ({
    page,
  }) => {
    await expect(
      page.getByRole("heading", { name: "Desktop Mode" }),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      page.getByRole("button", { name: "Start Camera" }),
    ).toBeVisible();
    await expect(page.getByTestId("manual-barcode-input")).toBeFocused();
  });

  test("a typed barcode nobody has opens a new product with that code", async ({
    page,
  }) => {
    const field = page.getByTestId("manual-barcode-input");
    await expect(field).toBeFocused({ timeout: 15000 });
    await field.fill("1234567890123");
    await field.press("Enter");

    const sheet = page.getByRole("dialog", { name: "New Product" });
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(sheet.getByText("Scanned code: 1234567890123")).toBeVisible();
  });

  test("a typed code the scan does not know offers to add it", async ({
    page,
  }) => {
    // A SKU or an alphanumeric barcode is no EAN: the scan registry answers
    // "nothing matched", and the screen offers to make the product with the
    // code it was found by instead of ending at the search.
    const code = `E2E${Date.now()}`;
    const field = page.getByTestId("manual-barcode-input");
    await expect(field).toBeFocused({ timeout: 15000 });
    await field.fill(code);
    await field.press("Enter");

    const failure = page.getByTestId("scan-lookup-failure");
    await expect(failure).toContainText(code, { timeout: 10000 });
    await expect(
      failure.getByRole("button", { name: "Add product" }),
    ).toBeVisible();
    await expect(
      failure.getByRole("button", { name: "Search products for this code" }),
    ).toBeVisible();

    await failure.getByRole("button", { name: "Add product" }).click();

    const sheet = page.getByRole("dialog", { name: "New Product" });
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(sheet.getByText(`Scanned code: ${code}`)).toBeVisible();
    await expect(sheet.getByLabel("Product name")).toHaveValue("");
  });

  // What a label's QR carries is its code; typed, it is read as the label,
  // which an unknown barcode is not: the sheet offers to attach it.
  test("a typed label code is read as the label", async ({ page }) => {
    const field = page.getByTestId("manual-barcode-input");
    await expect(field).toBeFocused({ timeout: 15000 });
    await field.fill(labelShortCode);
    await field.press("Enter");

    const sheet = page.getByRole("dialog", { name: "New Product" });
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(
      sheet.getByText(`Scanned code: ${labelShortCode}`),
    ).toBeVisible();
    await expect(
      sheet.getByRole("button", { name: "Attach to an existing product" }),
    ).toBeVisible();
  });
});
