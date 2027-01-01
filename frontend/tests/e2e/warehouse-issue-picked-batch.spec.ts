import { test, expect } from "./fixtures/auth";
import { startSeed } from "./helpers/receive-seed";

/**
 * Picking a batch row of the stock search fills the issue line from it: the
 * line reads the batch and date it stands for and stays closed, and the same
 * values sit in the optional fields once they are asked for.
 */
test.use({ viewport: { width: 1920, height: 1080 } });

test("a picked stock row keeps its batch and date on the issue line", async ({
  page,
  playwright,
  baseURL,
  authenticatedPage: _auth,
}, testInfo) => {
  const seed = await startSeed({ playwright }, baseURL, testInfo);
  const shelf = await seed.shelf("Picked batch");
  const supplier = await seed.partner("Picked batch", "SUPPLIER");
  const yogurt = await seed.product("Picked batch");
  const receipt = await seed.api.createDocument(seed.token, {
    type: "IN",
    partner_id: supplier.id,
    target_location_id: shelf.id,
    lines: [
      {
        product_template_id: yogurt.id,
        expected_quantity: 5,
        batch_number: "V-OLD",
        expiry_date: "2026-12-10",
      },
    ],
  });
  await seed.api.confirmDocument(seed.token, receipt.id);
  await seed.api.completeDocument(seed.token, receipt.id);

  await page.goto("/warehouse/issue");
  await page.getByRole("radio", { name: /For production or own use/ }).click();
  await page.getByRole("combobox", { name: /From location/ }).click();
  await page.getByPlaceholder(/Search location/).fill(shelf.name);
  await page.getByRole("option", { name: shelf.name }).click();
  await page.getByRole("combobox", { name: /Item/ }).fill(yogurt.name);
  await page
    .getByRole("option", { name: new RegExp(yogurt.name) })
    .first()
    .click();

  await expect(
    page.getByText(/Batch number: V-OLD · Expiry date/),
  ).toContainText("2026");
  await expect(page.getByLabel("Batch number")).toHaveCount(0);
  await page.getByRole("button", { name: "More fields" }).click();
  await expect(page.getByLabel("Batch number")).toHaveValue("V-OLD");
});
