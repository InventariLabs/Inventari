import { test, expect } from "./fixtures/auth";
import { startSeed, type ReceivingSeed } from "./helpers/receive-seed";

/**
 * A receipt an assistant wrote down with a key of its own. The person who
 * opens it reads who prepared it, answers once for the whole document, and
 * the shelf holds nothing until the goods are counted in.
 */

let seed: ReceivingSeed;
let keyId: string | null = null;

test.beforeEach(async ({ playwright, baseURL }, testInfo) => {
  seed = await startSeed({ playwright }, baseURL, testInfo);
});

// The organization's keys are counted: one left behind takes a later test's.
test.afterEach(async () => {
  if (!keyId) return;
  const gone = await seed.request.delete(`/api/v1/api-keys/${keyId}`, {
    headers: { Authorization: `Bearer ${seed.token}` },
  });
  keyId = null;
  expect(gone.ok(), await gone.text()).toBe(true);
});

/** Adds an assistant and returns its name and the headers it calls with. */
async function addAssistant() {
  const name = `Invoice reader ${seed.uid}`;
  const added = await seed.request.post("/api/v1/api-keys/assistants", {
    headers: { Authorization: `Bearer ${seed.token}` },
    data: { name, role: "user" },
  });
  expect(added.ok(), await added.text()).toBe(true);
  const { key } = (await added.json()) as {
    key: { id: string; raw_key: string };
  };
  keyId = key.id;
  return { name, headers: { "X-API-Key": key.raw_key } };
}

async function preparedReceipt(lines: (productId: string) => object[]) {
  const assistant = await addAssistant();
  const product = await seed.product("prepared");
  const shelf = await seed.shelf("prepared");
  const supplier = await seed.partner("prepared", "SUPPLIER");
  const made = await seed.request.post("/api/v1/warehouse/documents", {
    headers: assistant.headers,
    data: {
      type: "IN",
      partner_id: supplier.id,
      target_location_id: shelf.id,
      external_reference: `DN-${seed.uid}`,
      lines: lines(product.id),
    },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = (await made.json()) as { id: string };
  return { id, assistant, product, shelf };
}

test("a person approves a prepared receipt, and stock waits for the goods", async ({
  page,
  authenticatedPage: _auth,
}) => {
  const receipt = await preparedReceipt((productId) => [
    { product_template_id: productId, expected_quantity: "4" },
  ]);
  await page.goto(`/warehouse/documents/${receipt.id}`);
  const panel = page.getByTestId("prepared-receipt");
  await expect(panel).toContainText(receipt.assistant.name);

  await panel.getByRole("button", { name: "Approve" }).click();
  await page
    .getByRole("alertdialog", { name: "Approve this receipt?" })
    .getByRole("button", { name: "Approve" })
    .click();

  await expect(panel).toBeHidden();
  const document = await seed.api.getDocument(seed.token, receipt.id);
  expect(document.status).toBe("CONFIRMED");
  expect(await seed.onHand(receipt.product, receipt.shelf)).toBe(0);
});

test("a line without a product holds the approval, and a person can turn it down", async ({
  page,
  authenticatedPage: _auth,
}) => {
  const receipt = await preparedReceipt((productId) => [
    { product_template_id: productId, expected_quantity: "4" },
    { name: "Oat drink barista 1 l", expected_quantity: "6" },
  ]);
  await page.goto(`/warehouse/documents/${receipt.id}`);
  const panel = page.getByTestId("prepared-receipt");
  await expect(panel).toContainText("1 line has no product");
  await expect(panel.getByRole("button", { name: "Approve" })).toBeDisabled();
  await expect(
    page
      .getByRole("row", { name: /Oat drink barista/ })
      .getByText("No product matched"),
  ).toBeVisible();

  await panel.getByRole("button", { name: "Reject" }).click();
  const dialog = page.getByRole("alertdialog", {
    name: "Reject this receipt?",
  });
  await dialog.getByLabel("Reason (optional)").fill("Not our delivery");
  await dialog.getByRole("button", { name: "Reject" }).click();

  await expect(panel).toBeHidden();
  const document = await seed.api.getDocument(seed.token, receipt.id);
  expect(document.status).toBe("CANCELLED");
});

test("the new-product panel opens with its button in reach, and closing asks first", async ({
  page,
  authenticatedPage: _auth,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const name = `Oat drink ${seed.uid}`;
  const receipt = await preparedReceipt((productId) => [
    { product_template_id: productId, expected_quantity: "4" },
    { name, expected_quantity: "6" },
  ]);
  await page.goto(`/warehouse/documents/${receipt.id}`);
  await page
    .getByTestId("prepared-receipt")
    .getByRole("button", { name: "Correct" })
    .click();
  const form = page.getByRole("dialog");
  // Typing the name again searches for it and leaves the line as it was.
  await form.locator("#line-item-1-name").fill("");
  await form.locator("#line-item-1-name").fill(name);
  await page.getByTestId("line-item-create-product").click();

  // Read without a click: a click would scroll the button into view itself.
  await expect(
    form.getByRole("button", { name: `Add "${name}" as a new product` }),
  ).toBeInViewport({ ratio: 1 });

  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(page.locator("#document-quick-add-name")).toHaveValue(name);
});
