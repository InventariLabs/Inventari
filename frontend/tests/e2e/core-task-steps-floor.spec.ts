import { type Locator, type Page } from "@playwright/test";
import { expect } from "./fixtures/auth";
import {
  defineStepTask,
  openPickerField,
  type StepEnv,
} from "./helpers/core-task";
import { arrivedField, startCounting } from "./helpers/receive-screen";
import type { StepCounter } from "./helpers/step-counts";
import { showMoreUntilVisible } from "./helpers/todo-list";

/**
 * The floor's core tasks, walked the shortest way a person takes them from the
 * Start screen of Warehouse: receive a delivery, receive an order that is
 * waiting, issue to a customer, move goods between two locations, count a
 * shelf. Each is counted on a desktop and on a phone (`helpers/core-task.ts`),
 * and the outcome is read back through the API, so a walk that does not really
 * finish cannot come out shorter.
 *
 * A phone has its own path where the product gives it one: a delivery is
 * counted on the receiving session, a product is picked from the list the
 * search answers with and given its quantity before it joins the list.
 */

const PRODUCT_ON_SHELF = 20;

/** The partner or the location a person picks from its field's dialog. */
async function pickFromField(
  page: Page,
  steps: StepCounter,
  field: string,
  name: string,
) {
  const trigger = page.getByRole("combobox", { name: field, exact: true });
  await openPickerField(trigger, name, steps);
  await pickFromDialog(page, trigger, name);
}

/**
 * A picker dialog gives the focus back to its field as it closes. The walk
 * goes on once it has: typed into the next field before that, the item search
 * lost the focus to the location field, closed its suggestions and took the
 * option out from under the click, on a loaded machine twice in four runs.
 */
async function pickFromDialog(page: Page, field: Locator, name: string) {
  const option = page.getByRole("button", { name, exact: true });
  await option.click();
  await expect(option).toBeHidden();
  await expect(field).toBeFocused();
}

/**
 * The phone's receiving session books the delivery once the shelf is
 * confirmed: the label is scanned (here its code is typed, as a wedge scanner
 * would), then the count is closed as correct.
 */
async function finishOnReceivingSession(
  page: Page,
  product: string,
  quantity: number,
) {
  const session = page.getByRole("dialog");
  const codeLabel = session.getByText(/^LOC-/).first();
  await expect(codeLabel).toBeVisible();
  const code = ((await codeLabel.textContent()) ?? "").trim();
  const scan = session.getByRole("textbox", {
    name: /Scan any product/,
  });
  await scan.fill(code);
  await scan.press("Enter");
  await expect(session.getByText("Scan the location to confirm")).toBeHidden();
  // The card starts each line at zero: the worker sets what arrived before
  // confirming the line.
  await session
    .getByRole("spinbutton", { name: `How many of ${product} arrived` })
    .fill(String(quantity));
  await session
    .getByRole("button", { name: "Correct, finish receiving" })
    .click();
}

async function seedShelf(env: StepEnv, label: string, stock = 0) {
  const name = `E2E-Steps-${label}-Shelf-${env.uid}`;
  const shelf = await env.api.createStorage(env.token, {
    name,
    location_type: "SHELF",
  });
  const product = `E2E-Steps-${label}-Goods-${env.uid}`;
  const template = await env.api.createProductTemplate(env.token, {
    name: product,
  });
  if (stock > 0) {
    await env.api.createItemForTemplate(env.token, {
      name: product,
      template_id: template.id,
      location_id: shelf.id,
      quantity: stock,
    });
  }
  return {
    shelfId: shelf.id,
    shelfName: name,
    product,
    templateId: template.id,
  };
}

async function documentsOf(
  env: StepEnv,
  partnerId: string,
  type: string,
): Promise<Array<{ status: string }>> {
  const all = await env.api.listDocuments(
    env.token,
    `partner_id=${partnerId}&type=${type}`,
  );
  return all.filter((document) => document.type === type);
}

// ---------------------------------------------------------------------------
// Receive a delivery
// ---------------------------------------------------------------------------

defineStepTask({
  task: "receive-delivery",
  title: "receive a delivery from a supplier, with no order waiting",
  measureDialogs: false,
  start: "/warehouse/todo",
  seed: async (env) => {
    const where = await seedShelf(env, "Receive");
    const supplierName = `E2E-Steps-Receive-Supplier-${env.uid}`;
    const supplier = await env.api.createPartner(env.token, {
      name: supplierName,
      type: "SUPPLIER",
    });
    return { ...where, supplierName, supplierId: supplier.id, arrived: 4 };
  },
  walk: async (page, seed, viewport, steps) => {
    await page.getByRole("button", { name: /^Receive goods/ }).click();
    await pickFromField(page, steps, "From", seed.supplierName);
    await pickFromField(page, steps, "To location", seed.shelfName);

    // The phone keeps the search behind its bar, beside "Scan".
    if (viewport === "phone") {
      await page.getByRole("button", { name: "Enter a name" }).click();
      // The sheet slides up with the search in it. A person types once it has
      // arrived: a result list opened on the way is placed against a field
      // that is still moving.
      await page
        .getByRole("dialog")
        .evaluate((sheet) =>
          Promise.all(sheet.getAnimations().map((a) => a.finished)),
        );
    }
    await page
      .getByRole("combobox", { name: "Scan or search a product" })
      .fill(seed.product);
    await page
      .getByRole("option", { name: new RegExp(seed.product) })
      .first()
      .click();

    if (viewport === "desktop") {
      await page
        .getByLabel(`How many arrived: ${seed.product}`)
        .fill(String(seed.arrived));
      await page.getByRole("button", { name: "Receive into stock" }).click();
      await expect(
        page.getByRole("heading", { name: "Received 1 line" }),
      ).toBeVisible({ timeout: 15000 });
      return;
    }

    // The phone counts the delivery on the receiving session: the sheet only
    // names the goods and how many, the session books them.
    await page
      .getByRole("spinbutton", { name: `How many arrived: ${seed.product}` })
      .fill(String(seed.arrived));
    await page.getByRole("button", { name: "Finish", exact: true }).click();
    await startCounting(page);
    await finishOnReceivingSession(page, seed.product, seed.arrived);
    await expect(
      page.getByRole("button", { name: "Undo receipt" }).first(),
    ).toBeVisible({
      timeout: 15000,
    });
  },
  verify: async (env, seed) => {
    await expect
      .poll(() =>
        env.api.quantityOnHand(env.token, seed.templateId, seed.shelfId),
      )
      .toBe(seed.arrived);
    const receipts = await documentsOf(env, seed.supplierId, "IN");
    expect(receipts.map((receipt) => receipt.status)).toEqual(["COMPLETED"]);
  },
});

// ---------------------------------------------------------------------------
// Receive an order that is waiting
// ---------------------------------------------------------------------------

defineStepTask({
  task: "receive-from-order",
  title: "receive a delivery that a confirmed purchase order is waiting for",
  start: "/warehouse/todo",
  seed: async (env) => {
    const where = await seedShelf(env, "Order");
    const supplierName = `E2E-Steps-Order-Supplier-${env.uid}`;
    const supplier = await env.api.createPartner(env.token, {
      name: supplierName,
      type: "SUPPLIER",
    });
    const ordered = 6;
    const order = await env.api.createPurchaseOrder(env.token, {
      partner_id: supplier.id,
      status: "DRAFT",
      lines: [
        {
          product_template_id: where.templateId,
          quantity_ordered: ordered,
          unit_price: "2.00",
        },
      ],
    });
    const confirmed = await env.api.confirmPurchaseOrder(env.token, order.id);
    expect(confirmed.status).toBe("CONFIRMED");
    return { ...where, supplierName, supplierId: supplier.id, ordered };
  },
  walk: async (page, seed, viewport, steps) => {
    // The order is a task on the Start screen: one press opens the receipt
    // with the supplier, the goods and the counts filled in from it.
    // A phone's row says what it is, a desktop's what to do with it.
    const sentence =
      viewport === "desktop"
        ? `Receive delivery from ${seed.supplierName}`
        : `Delivery from ${seed.supplierName}`;
    const task = page
      .getByText(sentence)
      .locator("xpath=ancestor::*[.//button or self::button][1]");
    // The shared database holds more than a hundred older tasks; asking for
    // the rest of the list is the database's doing, not a step of the task.
    await steps.uncounted(() =>
      showMoreUntilVisible(page, page.getByText(sentence)),
    );
    await task
      .getByRole("button", {
        name: viewport === "desktop" ? "Receive delivery" : "Receive",
      })
      .click();
    await pickFromField(page, steps, "To location", seed.shelfName);

    if (viewport === "desktop") {
      // The order's lines arrive after the destination is chosen; pressing
      // before they do posts an empty sheet ("Add at least one line").
      await expect(arrivedField(page, seed.product)).toHaveValue(
        String(seed.ordered),
        { timeout: 15000 },
      );
      await page.getByRole("button", { name: "Receive into stock" }).click();
      await expect(
        page.getByRole("heading", { name: "Received 1 line" }),
      ).toBeVisible({ timeout: 15000 });
      return;
    }

    // The order names its supplier a moment after the sheet opens; a press
    // before the field shows it is refused ("Choose the supplier.") and opens
    // no session.
    await expect(
      page.getByRole("combobox", { name: "From", exact: true }),
    ).toContainText(seed.supplierName, { timeout: 15000 });
    await startCounting(page);
    await finishOnReceivingSession(page, seed.product, seed.ordered);
    await expect(
      page.getByRole("button", { name: "Undo receipt" }).first(),
    ).toBeVisible({
      timeout: 15000,
    });
  },
  verify: async (env, seed) => {
    await expect
      .poll(() =>
        env.api.quantityOnHand(env.token, seed.templateId, seed.shelfId),
      )
      .toBe(seed.ordered);
    const receipts = await documentsOf(env, seed.supplierId, "IN");
    expect(receipts.map((receipt) => receipt.status)).toEqual(["COMPLETED"]);
  },
});

// ---------------------------------------------------------------------------
// Issue to a customer
// ---------------------------------------------------------------------------

defineStepTask({
  task: "issue-to-customer",
  title: "issue goods to a customer",
  start: "/warehouse/todo",
  seed: async (env) => {
    const where = await seedShelf(env, "Issue", PRODUCT_ON_SHELF);
    const customerName = `E2E-Steps-Issue-Customer-${env.uid}`;
    const customer = await env.api.createPartner(env.token, {
      name: customerName,
      type: "CUSTOMER",
    });
    return { ...where, customerName, customerId: customer.id, sent: 3 };
  },
  walk: async (page, seed, viewport, steps) => {
    await page.getByRole("button", { name: /^Issue goods/ }).click();
    await pickFromField(page, steps, "Customer", seed.customerName);
    await pickFromField(page, steps, "From location", seed.shelfName);

    if (viewport === "desktop") {
      await page
        .getByRole("combobox", { name: "Item", exact: true })
        .fill(seed.product);
      await page
        .getByRole("option", { name: new RegExp(seed.product) })
        .first()
        .click();
      await page
        .getByRole("spinbutton", { name: "Quantity" })
        .fill(String(seed.sent));
    } else {
      // The phone answers a search with the products that stand on the
      // chosen shelf, and asks how many before the product joins the list.
      await page
        .getByRole("textbox", { name: "Scan or type a name" })
        .fill(seed.product);
      await page
        .getByRole("button", { name: new RegExp(`^${seed.product}`) })
        .click();
      await page
        .getByRole("spinbutton", { name: `How many: ${seed.product}` })
        .fill(String(seed.sent));
      await page.getByRole("button", { name: "Add", exact: true }).click();
    }

    await page.getByRole("button", { name: "Issue to the customer" }).click();
    await expect(
      page.getByRole("heading", { name: "Issued 1 line" }),
    ).toBeVisible({ timeout: 15000 });
  },
  verify: async (env, seed) => {
    await expect
      .poll(() =>
        env.api.quantityOnHand(env.token, seed.templateId, seed.shelfId),
      )
      .toBe(PRODUCT_ON_SHELF - seed.sent);
    const deliveries = await documentsOf(env, seed.customerId, "OUT");
    expect(deliveries.map((delivery) => delivery.status)).toEqual([
      "COMPLETED",
    ]);
  },
});

// ---------------------------------------------------------------------------
// Move between locations
// ---------------------------------------------------------------------------

defineStepTask({
  task: "move-between-locations",
  title: "move goods from one location to another",
  start: "/warehouse/todo",
  seed: async (env) => {
    const from = await seedShelf(env, "MoveFrom", PRODUCT_ON_SHELF);
    const to = await env.api.createStorage(env.token, {
      name: `E2E-Steps-MoveTo-Shelf-${env.uid}`,
      location_type: "SHELF",
    });
    return {
      ...from,
      toId: to.id,
      toName: `E2E-Steps-MoveTo-Shelf-${env.uid}`,
      moved: 5,
    };
  },
  walk: async (page, seed, viewport, steps) => {
    await page.getByRole("button", { name: /^Move/ }).click();
    await pickFromField(page, steps, "From location", seed.shelfName);
    await pickFromField(page, steps, "To location", seed.toName);

    if (viewport === "desktop") {
      await page
        .getByRole("combobox", { name: "Item", exact: true })
        .fill(seed.product);
      await page
        .getByRole("option", { name: new RegExp(seed.product) })
        .first()
        .click();
      await page
        .getByRole("spinbutton", { name: "Quantity" })
        .fill(String(seed.moved));
    } else {
      await page
        .getByRole("textbox", { name: "Scan or type a name" })
        .fill(seed.product);
      await page
        .getByRole("button", { name: new RegExp(`^${seed.product}`) })
        .click();
      await page
        .getByRole("spinbutton", { name: `How many: ${seed.product}` })
        .fill(String(seed.moved));
      await page.getByRole("button", { name: "Add", exact: true }).click();
    }

    await page.getByRole("button", { name: "Move", exact: true }).click();
    await expect(page.getByRole("heading", { name: /^Moved / })).toBeVisible({
      timeout: 15000,
    });
  },
  verify: async (env, seed) => {
    await expect
      .poll(() => env.api.quantityOnHand(env.token, seed.templateId, seed.toId))
      .toBe(seed.moved);
    expect(
      await env.api.quantityOnHand(env.token, seed.templateId, seed.shelfId),
    ).toBe(PRODUCT_ON_SHELF - seed.moved);
  },
});

// ---------------------------------------------------------------------------
// Count a shelf
// ---------------------------------------------------------------------------

defineStepTask({
  task: "count-a-shelf",
  title: "count one shelf and post the difference",
  start: "/warehouse/todo",
  seed: async (env) => {
    const where = await seedShelf(env, "Count", 10);
    return { ...where, counted: 8 };
  },
  walk: async (page, seed, viewport, steps) => {
    await page.getByRole("button", { name: /^Count/ }).click();
    // The list opens on the first page of locations by name, which holds a
    // clean database's; the shared one holds more, so the name is typed
    // without counting it (see openPickerField). A phone has one field for
    // the name and for the code on the label.
    const find = page.getByRole("textbox", {
      name:
        viewport === "phone"
          ? "Location name or label code"
          : "Find a location",
    });
    await steps.uncounted(async () => {
      await find.fill(seed.shelfName);
      await find.blur();
    });
    // A desktop's row says more after the name, a phone's button is the name.
    await page
      .getByRole("button", { name: new RegExp(`^${seed.shelfName}( |$)`) })
      .click();
    // The chosen place is named above the button, which reads the same for
    // every place since the footer gave a long name its own line.
    await expect(page.getByTestId("chosen-place")).toContainText(
      seed.shelfName,
    );
    await page.getByRole("button", { name: "Start counting" }).click();

    await page
      .getByRole("textbox", { name: `Counted quantity of ${seed.product}` })
      .fill(String(seed.counted));
    await page
      .getByRole("button", { name: `Save the count for ${seed.product}` })
      .click();
    await page.getByRole("button", { name: "Complete stock take" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Complete", exact: true })
      .click();
    await expect(
      page.getByText("The differences were posted as stock adjustment"),
    ).toBeVisible({ timeout: 15000 });
  },
  verify: async (env, seed) => {
    await expect
      .poll(() =>
        env.api.quantityOnHand(env.token, seed.templateId, seed.shelfId),
      )
      .toBe(seed.counted);
  },
});
