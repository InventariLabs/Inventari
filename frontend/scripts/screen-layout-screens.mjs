/**
 * What the screen layout check opens, and the records it needs there.
 *
 * The check works in an organization of its own (`manage.py qa fixture
 * --variant one`), so what it measures depends on the code and not on what a
 * stack happens to hold. `seed` adds one record of each kind a screen needs;
 * it is found again on the next run, never added twice.
 */

/** A day far enough ahead that no screen reads it as overdue. */
const AHEAD = 30;
const day = (offset) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/**
 * Put one record of each kind in the organization and return their ids.
 * `call(method, path, body)` is an authorized request answering the JSON.
 */
export async function seed(call) {
  const list = async (path) => {
    const answer = await call("GET", path);
    return Array.isArray(answer) ? answer : (answer.items ?? []);
  };
  /** The first record at `path`, made with `body` when there is none. */
  const one = async (path, body, listPath = path) =>
    (await list(listPath))[0] ?? (await call("POST", path, body()));

  const location = await one("/api/v1/locations", () => ({ name: "Shelf A" }));
  // The fixture's product, by name: the list's first row changes as records
  // are added.
  const item = await one(
    "/api/v1/items",
    () => ({ name: "QA Product", quantity: 5, location_id: location.id }),
    "/api/v1/items?search=QA%20Product",
  );
  const partners = await list("/api/v1/partners");
  const customer = partners.find((p) => p.type === "CUSTOMER") ?? partners[0];
  const supplier = partners.find((p) => p.type === "SUPPLIER") ?? partners[0];
  const line = { product_template_id: item.template_id };

  // Two equal lines so the lines header shows its consolidate action in the
  // draft receipt's sheet at both widths.
  const receiptLines = [
    { ...line, expected_quantity: "2" },
    { ...line, expected_quantity: "2" },
  ];
  const document = await one(
    "/api/v1/warehouse/documents",
    () => ({
      type: "IN",
      partner_id: supplier.id,
      target_location_id: location.id,
      lines: receiptLines,
    }),
    "/api/v1/warehouse/documents?type=IN&status=DRAFT",
  );
  // A draft seeded before the receipt carried two equal lines is brought to
  // that shape, so the check measures the consolidate action on an old stack.
  const draft = await call("GET", `/api/v1/warehouse/documents/${document.id}`);
  const lineKey = (row) =>
    JSON.stringify([
      row.item_id ?? row.product_template_id ?? row.name?.trim() ?? "",
      row.batch_number ?? "",
      row.expiry_date ?? "",
      row.unit_price ?? "",
      row.tax_rate ?? "",
      row.uom_id ?? "",
    ]);
  const hasDuplicates = (draft.lines ?? []).some((row, index, rows) =>
    rows.slice(0, index).some((other) => lineKey(other) === lineKey(row)),
  );
  if (!hasDuplicates) {
    await call("PUT", `/api/v1/warehouse/documents/${document.id}`, {
      lines: receiptLines,
    });
  }
  // A confirmed order: the QA fixture holds an incoming order (AWAITING) whose
  // screen asks the seller to confirm it instead of opening the seller's order
  // sheets (a payment, added lines, edited details).
  const order = await one(
    "/api/v1/sales/orders",
    () => ({
      partner_id: customer.id,
      lines: [{ ...line, quantity: "2", unit_price: "12.50" }],
    }),
    "/api/v1/sales/orders?status=CONFIRMED",
  );
  const purchase = await one("/api/v1/purchase-orders", () => ({
    partner_id: supplier.id,
    lines: [{ ...line, quantity_ordered: "10", unit_price: "8.00" }],
  }));
  // The drill by name: the fixture's own asset is out, and offers no check-out.
  const drills = "/api/v1/equipment/assets?search=Drill";
  const asset = await one(
    "/api/v1/equipment/items/bulk",
    () => ({
      name: "Drill",
      location_id: location.id,
      entries: [{ serial_number: "SN-1" }],
    }),
    drills,
  );
  const assetId = asset.id ?? (await list(drills))[0]?.id ?? item.id;
  const booking = await one("/api/v1/rentals/bookings", () => ({
    borrower_name: "Alex Borrower",
    starts_at: `${day(AHEAD)}T09:00:00Z`,
    ends_at: `${day(AHEAD + 2)}T17:00:00Z`,
    lines: [{ item_id: assetId }],
  }));
  const recipe = await one("/api/v1/recipes", () => ({ name: "Porridge" }));
  const mealPlan = await one("/api/v1/recipes/meal-plans", () => ({
    start_date: day(0),
    end_date: day(6),
  }));
  const bom = await one("/api/v1/maker/recipes", () => ({
    output_template_id: item.template_id,
    name: "Granola",
  }));
  const production = await one("/api/v1/maker/production/orders", () => ({
    output_template_id: item.template_id,
    output_location_id: location.id,
    recipe_id: bom.id,
    planned_qty: "1",
    confirm_shortage: true,
  }));
  const stockTake = await one("/api/v1/stock-takes", () => ({
    name: "Shelf count",
    location_id: location.id,
  }));
  const shopping = await one("/api/v1/shopping-lists", () => ({
    name: "Weekly",
  }));

  // A batch is born by receiving stock with a batch number.
  let [lot] = await list("/api/v1/stock-lots");
  if (!lot) {
    const receipt = await call("POST", "/api/v1/warehouse/documents", {
      type: "IN",
      partner_id: supplier.id,
      target_location_id: location.id,
      lines: [
        {
          ...line,
          expected_quantity: "6",
          batch_number: "LOT-1",
          expiry_date: day(AHEAD * 6),
        },
      ],
    });
    await call("PATCH", `/api/v1/warehouse/documents/${receipt.id}/confirm`);
    await call("PATCH", `/api/v1/warehouse/documents/${receipt.id}/complete`, {
      complete_as_planned: true,
    });
    [lot] = await list("/api/v1/stock-lots");
  }
  const campaign = await one("/api/v1/equipment/campaigns", () => ({
    name: "Yearly check",
    deadline: `${day(AHEAD)}T12:00:00Z`,
  }));

  return {
    lot: lot.id,
    campaign: campaign.id,
    location: location.id,
    item: item.id,
    partner: customer.id,
    document: document.id,
    order: order.id,
    purchase: purchase.id,
    asset: assetId,
    booking: booking.id,
    recipe: recipe.id,
    mealPlan: mealPlan.id,
    bom: bom.id,
    production: production.id,
    stockTake: stockTake.id,
    shopping: shopping.id,
  };
}

/** Every address with a screen of its own, the signed-in ones first. */
export const SCREENS = [
  "/",
  "/launcher",
  "/apps",
  "/inventory",
  "/inventory/items",
  "/inventory/items/add",
  "/inventory/items/archived",
  "/inventory/items/:item",
  "/inventory/stock",
  "/inventory/stock/as-of",
  "/inventory/stock/value-movement",
  "/inventory/lots",
  "/inventory/lots/:lot",
  "/inventory/moves",
  "/inventory/labels",
  "/inventory/categories",
  "/inventory/scan",
  "/inventory/locations",
  "/inventory/locations/archived",
  "/inventory/locations/:location",
  "/inventory/stats",
  "/inventory/stats/analytics",
  "/inventory/stats/waste",
  "/inventory/stats/reconciliation",
  "/inventory/stock-takes",
  "/inventory/stock-takes/count",
  "/inventory/stock-takes/:stockTake/counting",
  "/inventory/stock-takes/:stockTake/report",
  "/partners",
  "/partners/:partner",
  "/warehouse/all",
  "/warehouse/todo",
  "/warehouse/board",
  "/warehouse/approvals",
  "/warehouse/history",
  "/warehouse/register",
  "/warehouse/scan",
  "/warehouse/receive",
  "/warehouse/issue",
  "/warehouse/move",
  "/warehouse/templates",
  "/warehouse/putaway-rules",
  "/warehouse/location-settings",
  "/warehouse/occupancy",
  "/warehouse/settings",
  "/warehouse/periods",
  "/warehouse/cost-variances",
  "/warehouse/documents/:document",
  "/purchase-orders",
  "/purchase-orders/:purchase",
  "/purchase-orders/:purchase/linked-receipts",
  "/purchase-orders/templates",
  "/purchase-orders/settings",
  "/purchase-orders/pricelist",
  "/purchase-orders/reorder-rules",
  "/sales",
  "/sales/orders",
  "/sales/orders/new",
  "/sales/orders/:order",
  "/sales/prices",
  "/sales/report",
  "/sales/import",
  "/sales/guide",
  "/order-link",
  "/order-link/settings",
  "/order-link/guide",
  "/rentals",
  "/rentals/calendar",
  "/rentals/bookings",
  "/rentals/bookings/new",
  "/rentals/bookings/:booking",
  "/rentals/bookings/:booking/pickup",
  "/rentals/kits",
  "/rentals/blocks",
  "/rentals/settings",
  "/rentals/guide",
  "/equipment",
  "/equipment/add",
  "/equipment/assets",
  "/equipment/:asset",
  "/equipment/:asset/edit",
  "/equipment/my",
  "/equipment/categories",
  "/equipment/templates",
  "/equipment/locations",
  "/equipment/locations/archived",
  "/equipment/campaigns",
  "/equipment/campaigns/:campaign",
  "/equipment/settings",
  "/maker",
  "/maker/recipes/new",
  "/maker/recipes/:bom",
  "/maker/production",
  "/maker/production/plan",
  "/maker/production/:production",
  "/maker/production/:production/record",
  "/maker/settings",
  "/recipes",
  "/recipes/:recipe",
  "/recipes/meal-planner",
  "/recipes/meal-planner/:mealPlan",
  "/recipes/unlinked-ingredients",
  "/recipes/ingredient-data",
  "/recipes/settings",
  "/shopping-lists",
  "/shopping-lists/:shopping",
  "/approvals",
  "/approvals/workflows",
  "/mcp-server",
  "/settings",
  "/settings/profile",
  "/settings/my-modules",
  "/settings/about",
  "/settings/ai",
  "/settings/email",
  "/settings/audit-log",
  "/settings/roles",
  "/settings/api-keys",
  "/settings/webhooks",
  "/settings/modules/stats",
  "/settings/modules/warehouse",
];

/**
 * The forms behind a screen's own buttons: the address and the English name of
 * the button that opens the dialog or the sheet.
 */
export const DIALOGS = [
  ["/inventory/items", "Import"],
  ["/inventory/items/:item", "Move"],
  ["/inventory/items/:item", "Edit"],
  ["/inventory/items/:item", "Delete"],
  ["/inventory/categories", "Add Category"],
  ["/inventory/labels", "Generate Labels"],
  ["/inventory/locations", "Add location"],
  ["/inventory/stock-takes", "New stock take"],
  ["/partners", "New partner"],
  ["/partners", "Import"],
  ["/partners/:partner", "Edit"],
  ["/warehouse/all", "Opening stock"],
  ["/warehouse/templates", "Add template"],
  ["/warehouse/putaway-rules", "Add rule"],
  ["/warehouse/documents/:document", "Edit"],
  ["/purchase-orders", "Create order"],
  ["/purchase-orders/reorder-rules", "Add rule"],
  ["/sales/orders/:order", "Record a payment"],
  ["/sales/orders/:order", "Add lines"],
  ["/sales/orders/:order", "Edit details"],
  ["/order-link", "Issue a link"],
  ["/rentals/kits", "New kit"],
  ["/rentals/blocks", "New block"],
  ["/rentals/bookings/:booking", "Extend"],
  ["/equipment/:asset", "Check Out"],
  ["/equipment/categories", "Add Category"],
  ["/equipment/locations", "Add Location"],
  ["/equipment/campaigns", "New attestation"],
  ["/maker/production", "New batch"],
  ["/recipes", "New recipe"],
  ["/recipes", "Import recipe"],
  ["/recipes", "New collection"],
  ["/recipes/meal-planner", "New Plan"],
  ["/shopping-lists", "New list"],
  ["/shopping-lists/:shopping", "Add"],
  ["/approvals/workflows", "Create Workflow"],
  ["/settings/ai", "Add connection"],
  ["/settings/roles", "Create role"],
  ["/settings/api-keys", "Generate New Key"],
  ["/settings/webhooks", "Add webhook"],
];

/** What a visitor with no account meets. The order link adds its own page. */
export const SIGNED_OUT = [
  "/login",
  "/register",
  "/forgot-password",
  "/privacy",
];
