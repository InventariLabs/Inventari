/**
 * What the screen layout check opens, and the records it needs there.
 *
 * The check works in its own organization (`manage.py qa fixture --variant
 * one`), so it measures the code, not what a stack happens to hold. `seed` adds
 * of each kind an easy record, one as long as people really type and, where
 * there are many optional fields, one that leaves them empty. A single-record
 * address opens the long one, `:empty…` the empty one. A later run finds them
 * again and adds none twice.
 */

/** A day far enough ahead that no screen reads it as overdue. */
const AHEAD = 30;
const day = (offset) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** A category group, which the categories screen can filter by and rename. */
const GROUP = "Lager und Vorräte";

/** The tab of a partner's page that the sales module fills. */
const salesTab = (page) => page.getByRole("tab", { name: /^Sales/ });

/** The `name` button that follows the heading `title`. */
const under = (title, name) => (page) =>
  page
    .getByRole("heading", { name: title, exact: true })
    .locator(`xpath=following::button[normalize-space(.)="${name}"][1]`);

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

  await one(
    "/api/v1/warehouse/documents",
    () => ({
      type: "IN",
      partner_id: supplier.id,
      target_location_id: location.id,
      lines: [{ ...line, expected_quantity: "2" }],
    }),
    "/api/v1/warehouse/documents?type=IN&status=DRAFT",
  );
  await one("/api/v1/warehouse/requests", () => ({
    lines: [{ ...line, quantity: "1" }],
  }));
  // The QA fixture's incoming order is AWAITING, and its screen only asks to
  // confirm it; a confirmed one offers the seller's order sheets.
  await one(
    "/api/v1/sales/orders",
    () => ({
      partner_id: customer.id,
      lines: [{ ...line, quantity: "2", unit_price: "12.50" }],
    }),
    "/api/v1/sales/orders?status=CONFIRMED",
  );
  await one("/api/v1/purchase-orders", () => ({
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
  await one("/api/v1/equipment/inspections/plans", () => ({
    name: "Yearly service",
    item_id: assetId,
    interval_months: 12,
    first_due_date: day(AHEAD),
  }));
  await one("/api/v1/rentals/bookings", () => ({
    borrower_name: "Alex Borrower",
    starts_at: `${day(AHEAD)}T09:00:00Z`,
    ends_at: `${day(AHEAD + 2)}T17:00:00Z`,
    lines: [{ item_id: assetId }],
  }));
  await one("/api/v1/recipes", () => ({ name: "Porridge" }));
  await one("/api/v1/recipes/meal-plans", () => ({
    start_date: day(0),
    end_date: day(6),
  }));
  const bom = await one("/api/v1/maker/recipes", () => ({
    output_template_id: item.template_id,
    name: "Granola",
  }));
  await one("/api/v1/maker/production/orders", () => ({
    output_template_id: item.template_id,
    output_location_id: location.id,
    recipe_id: bom.id,
    planned_qty: "1",
    confirm_shortage: true,
  }));
  await one("/api/v1/stock-takes", () => ({
    name: "Shelf count",
    location_id: location.id,
  }));
  await one("/api/v1/shopping-lists", () => ({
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
  await one("/api/v1/equipment/campaigns", () => ({
    name: "Yearly check",
    deadline: `${day(AHEAD)}T12:00:00Z`,
  }));
  await one(
    "/api/v1/organizations/my/invitation-code",
    () => ({ role: "user", email: "new.colleague@example.com" }),
    "/api/v1/organizations/my/invitations",
  );

  const long = await seedLong({ call, list, shortItem: item });
  const empty = await seedEmpty({ call, list });
  const states = await seedStates({ call, list, customer, location });
  return { ...long, ...empty, ...states };
}

/**
 * What a window needs before its button shows: orders in the states that offer
 * each step, a price list, a role of the organization's own and a category
 * group.
 */
async function seedStates({ call, list, customer, location }) {
  // A product of their own: what these orders reserve and hand over would
  // change what the other screens say of the shared one.
  const name = "Kühlakku 400 g";
  const search = `/api/v1/items?search=${encodeURIComponent(name)}`;
  const item =
    (await list(search))[0] ??
    (await call("POST", "/api/v1/items", {
      name,
      quantity: 5,
      location_id: location.id,
    }));
  // A product nothing was ever received of: its definition can still be edited.
  const unstocked = "Etikettenrolle";
  const known = await list(
    `/api/v1/items/product-templates?search=${unstocked}`,
  );
  const label =
    known.find((row) => row.name === unstocked) ??
    (await call("POST", "/api/v1/items/product-templates", {
      name: unstocked,
    }));
  // A recipe for the ordered product: its short line can then be promised from
  // a run.
  const recipes = await list("/api/v1/maker/recipes?limit=200");
  if (!recipes.some((row) => row.name === name)) {
    await call("POST", "/api/v1/maker/recipes", {
      output_template_id: item.template_id,
      name,
      lines: [{ child_template_id: label.id, qty_per_batch: "1", unit: "pcs" }],
    });
  }
  const order = async (reference, quantity, body = {}) =>
    (await list("/api/v1/sales/orders?limit=200")).find(
      (row) =>
        row.customer_reference === reference && row.status !== "CANCELLED",
    ) ??
    (await call("POST", "/api/v1/sales/orders", {
      partner_id: customer.id,
      customer_reference: reference,
      dispatch_location_id: location.id,
      lines: [
        {
          product_template_id: item.template_id,
          quantity,
          unit_price: "12.50",
        },
      ],
      ...body,
    }));
  // Past its date, an offer asks for a new one before it is confirmed.
  const offer = await order("LAYOUT-OFFER", "1", {
    as_offer: true,
    valid_until: day(-AHEAD),
  });
  // Handed over: it can take a return and waits for an invoice number.
  let shipped = await order("LAYOUT-SHIPPED", "1");
  shipped = await call("GET", `/api/v1/sales/orders/${shipped.id}`);
  if (shipped.lines.every((row) => Number(row.quantity_shipped) === 0)) {
    await call("POST", `/api/v1/sales/orders/${shipped.id}/handover`, {
      version: shipped.version,
    });
  }
  // More than any stock holds, so a line asks where the rest comes from.
  const short = await order("LAYOUT-BACKORDER", "5000");
  const [incoming] = await list("/api/v1/sales/orders?status=AWAITING");

  const named = async (path, name, body = {}) =>
    (await list(path)).find((row) => row.name === name) ??
    (await call("POST", path, { name, ...body }));
  await named("/api/v1/sales/price-lists", "Großabnehmer und Betriebsküchen", {
    rule_percent: "-10",
  });
  await named("/api/v1/roles", "Lagerleitung Kühlhaus");
  await named("/api/v1/categories?limit=200", "Trockenware", {
    group_label: GROUP,
  });

  return {
    offer: offer.id,
    shipped: shipped.id,
    short: short.id,
    incoming: incoming.id,
  };
}

/**
 * The long records: realistic names close to what the forms accept, a German
 * compound with nowhere to break, quantities and prices with all their digits.
 */
const LONG = {
  location:
    "Kühlhaus Nord, Tiefkühllagerbereich 3, Schwerlastregal 14, oberste Ebene hinter der Verladerampe",
  product:
    "Bio-Roggenvollkornmehl Type 1150 aus kontrolliert ökologischem Landbau, Großgebinde für Bäckereien und Gemeinschaftsverpflegung",
  brand: "Getreidemühlenbetriebe Oberhauser-Wettstein & Söhne",
  sku: "BIO-RVM-1150-KBA-GROSSGEBINDE-25KG-2026",
  barcode: "05901234123457",
  partner:
    "Przedsiębiorstwo Produkcyjno-Handlowo-Usługowe Wiśniewska-Kowalczyk i Wspólnicy Spółka z ograniczoną odpowiedzialnością Spółka komandytowa",
  email: "bartholomew.fitzgerald@northwind-industries-holdings.example.com",
  person: "María José de la Cruz y Fernández-Oberhauser",
  recipe:
    "Roggenvollkornbrot nach Großmutters Art mit Natursauerteig, Sonnenblumenkernen und gerösteten Zwiebeln",
  batch: "CHARGE-2026-12-ROGGENVOLLKORNMEHL-0000184467-NACHLIEFERUNG",
  asset:
    "Akku-Schlagbohrschrauber Professional 18 V mit zwei Ersatzakkus, Schnellladegerät und Transportkoffer",
  serial: "SN-2026-AKKUSCHLAGBOHRSCHRAUBER-000018446744",
  stockTake:
    "Jahresinventur Kühlhaus Nord einschließlich Tiefkühllagerbereich und Außenlager, zweite Zählung",
  shopping:
    "Wocheneinkauf für die Betriebskantine und das Sommerfest der Nachbarschaftshilfe",
  inspection:
    "Wiederkehrende Sicherheitsprüfung der Elektrowerkzeuge einschließlich Ersatzakkus und Ladegeräten",
  campaign:
    "Jährliche Bestätigung der ausgegebenen Elektrowerkzeuge für alle Außendienstmitarbeiter",
  purpose:
    "Verpflegung beim Sommerfest der Nachbarschaftshilfe und Vorrat für die Betriebskantine in der Woche danach",
  reference: "BESTELLUNG-2026-12-NACHLIEFERUNG-BETRIEBSKANTINE-0000184467",
  quantity: "123456.125",
  price: "12345.67",
};

/** The long records, and their ids for the screens with an address. */
async function seedLong({ call, list, shortItem }) {
  /** The record whose `field` is `value`, made with `body` when missing. */
  const named = async (path, [field, value], body, query = "") =>
    (await list(`${path}${query}`)).find((row) => row[field] === value) ??
    (await call("POST", path, { [field]: value, ...body }));
  const search = (text) => `?search=${encodeURIComponent(text)}`;

  const location = await named("/api/v1/locations", ["name", LONG.location], {
    description: "Schlüssel beim Schichtleiter, Zugang nur mit Kälteschutz",
  });
  const category = await named(
    "/api/v1/categories",
    ["name", "Getreideerzeugnisse und Backzutaten"],
    {},
    "?limit=200",
  );
  const kilogram = (await list("/api/v1/uoms")).find(
    (uom) => uom.symbol === "kg",
  );
  // The batch received below is a second row of the same product, so the
  // first one is told by its barcode, which only it was given.
  const item = await named(
    "/api/v1/items",
    ["name", LONG.product],
    {
      quantity: LONG.quantity,
      location_id: location.id,
      category_id: category.id,
      brand: LONG.brand,
      sku: LONG.sku,
      barcode: LONG.barcode,
      uom_id: kilogram.id,
      purchase_price: LONG.price,
      expiry_date: day(AHEAD),
      min_quantity: 234567,
      description: "Trocken lagern und angebrochene Säcke zuerst verbrauchen.",
    },
    `${search("Bio-Roggenvollkornmehl")}&sort_by=created_at&sort_order=asc`,
  );
  const partner = (type) =>
    named(
      "/api/v1/partners",
      ["code", `WISNIEWSKA-KOWALCZYK-${type}-0001`],
      {
        name: LONG.partner,
        type,
        tax_id: "PL5260250995",
        email: LONG.email,
        phone: "+48 22 123 45 67 wew. 8901",
        website:
          "https://www.northwind-industries-holdings.example.com/pl/kontakt",
        contact_person: LONG.person,
        address: {
          street: "ul. Marszałka Józefa Piłsudskiego 123/125 lok. 47",
          city: "Konstantynów Łódzki",
          postal_code: "95-050",
          country: "PL",
        },
      },
      `?type=${type}&limit=100`,
    );
  const supplier = await partner("SUPPLIER");
  const customer = await partner("CUSTOMER");

  const line = { product_template_id: item.template_id };
  const received = {
    ...line,
    expected_quantity: LONG.quantity,
    unit_price: LONG.price,
    batch_number: LONG.batch,
    expiry_date: day(AHEAD * 6),
  };
  const receipt = (external_reference, lines) =>
    named(
      "/api/v1/warehouse/documents",
      ["external_reference", external_reference],
      {
        type: "IN",
        partner_id: supplier.id,
        target_location_id: location.id,
        lines,
      },
      "?type=IN&limit=100",
    );
  const theLot = async () =>
    (
      await list(`/api/v1/stock-lots?product_template_id=${item.template_id}`)
    )[0];
  let lot = await theLot();
  if (!lot) {
    const { id } = await receipt(`${LONG.reference}-1`, [received]);
    await call("PATCH", `/api/v1/warehouse/documents/${id}/confirm`);
    await call("PATCH", `/api/v1/warehouse/documents/${id}/complete`, {
      complete_as_planned: true,
    });
    lot = await theLot();
  }
  // Two equal lines, so the draft's sheet shows its consolidate action.
  const document = await receipt(LONG.reference, [received, received]);
  await named("/api/v1/warehouse/requests", ["purpose", LONG.purpose], {
    needed_by: day(AHEAD),
    lines: [
      { ...line, quantity: LONG.quantity },
      { product_template_id: shortItem.template_id, quantity: "2" },
    ],
  });
  const order = await named(
    "/api/v1/sales/orders",
    ["customer_reference", LONG.reference],
    {
      partner_id: customer.id,
      dispatch_location_id: location.id,
      delivery_address:
        "ul. Marszałka Józefa Piłsudskiego 123/125 lok. 47, 95-050 Konstantynów Łódzki",
      lines: [{ ...line, quantity: LONG.quantity, unit_price: LONG.price }],
    },
    `?status=CONFIRMED&partner_id=${customer.id}`,
  );
  const purchase = await named(
    "/api/v1/purchase-orders",
    ["partner_id", supplier.id],
    {
      lines: [
        { ...line, quantity_ordered: LONG.quantity, unit_price: LONG.price },
      ],
    },
    `?partner_id=${supplier.id}`,
  );
  const assets = `/api/v1/equipment/assets${search("Akku-Schlagbohrschrauber")}`;
  if ((await list(assets)).length === 0) {
    await call("POST", "/api/v1/equipment/items/bulk", {
      name: LONG.asset,
      location_id: location.id,
      brand: LONG.brand,
      purchase_price: LONG.price,
      entries: [
        { serial_number: LONG.serial, asset_tag: `WERKZEUG-${LONG.serial}` },
      ],
    });
  }
  const [asset] = await list(assets);
  // Overdue, so the due list shows both states beside each other.
  await named(
    "/api/v1/equipment/inspections/plans",
    ["name", LONG.inspection],
    {
      item_id: asset.id,
      interval_months: 6,
      first_due_date: day(-AHEAD),
      usual_performer: LONG.partner,
    },
    "?limit=200",
  );
  const booking = await named(
    "/api/v1/rentals/bookings",
    ["borrower_name", LONG.person],
    {
      borrower_email: LONG.email,
      starts_at: `${day(AHEAD)}T09:00:00Z`,
      ends_at: `${day(AHEAD + 2)}T17:00:00Z`,
      lines: [{ item_id: asset.id }],
    },
  );
  // The fixture prices the models already there, which on a fresh stack this one
  // is not. The same figures as its own: fewer would narrow the name's column to
  // four lines, which the check takes for a tile and skips.
  const { rules = [] } = await call("GET", "/api/v1/rentals/price-rules");
  if (!rules.some((rule) => rule.model === LONG.asset)) {
    await call("PUT", "/api/v1/rentals/price-rules", {
      model: LONG.asset,
      day: "40",
      week: "200",
      deposit_amount: "100",
      late_fee: "25",
    });
  }
  const recipe = await named(
    "/api/v1/recipes",
    ["name", LONG.recipe],
    {
      description:
        "Den Sauerteig am Vortag ansetzen und über Nacht reifen lassen.",
      servings: 120,
      prep_time_minutes: 1440,
      tags: ["Betriebskantine", "Resteverwertung-Wochenende", "Glutenfrei"],
      ingredients: [
        {
          name: LONG.product,
          quantity: LONG.quantity,
          uom_id: kilogram.id,
          template_id: item.template_id,
        },
        { name: "Salz", quantity: "2.5", uom_id: kilogram.id },
      ],
    },
    search("Roggenvollkornbrot"),
  );
  // A finished cook, which the history offers to put leftovers away from.
  const cooks = `/api/v1/recipes/${recipe.id}/history`;
  if ((await list(cooks)).length === 0) await call("POST", cooks, {});
  // Next to this week's easy plan, so each week has one.
  const mealPlan = await named(
    "/api/v1/recipes/meal-plans",
    ["name", "Speiseplan der Betriebskantine und der Nachbarschaftshilfe"],
    { start_date: day(7), end_date: day(13) },
  );
  const { entries = [] } = await call(
    "GET",
    `/api/v1/recipes/meal-plans/${mealPlan.id}`,
  );
  if (entries.length === 0) {
    for (const slot of ["LUNCH", "DINNER"]) {
      await call("POST", `/api/v1/recipes/meal-plans/${mealPlan.id}/entries`, {
        // The plan's own start: on a later run it is not a week from today.
        date: mealPlan.start_date,
        slot,
        recipe_id: recipe.id,
      });
    }
  }
  const bom = await named(
    "/api/v1/maker/recipes",
    ["name", LONG.recipe],
    {
      output_template_id: item.template_id,
      batch_yield_qty: LONG.quantity,
      batch_yield_uom_id: kilogram.id,
      lines: [
        {
          child_template_id: shortItem.template_id,
          qty_per_batch: 12345,
          unit: "pcs",
        },
      ],
    },
    search("Roggenvollkornbrot"),
  );
  const production = await named(
    "/api/v1/maker/production/orders",
    ["output_template_id", item.template_id],
    {
      output_location_id: location.id,
      recipe_id: bom.id,
      planned_qty: LONG.quantity,
      output_lot_name: LONG.batch,
      confirm_shortage: true,
    },
    `?output_template_id=${item.template_id}`,
  );
  const stockTake = await named(
    "/api/v1/stock-takes",
    ["name", LONG.stockTake],
    { location_id: location.id },
  );
  const shopping = await named(
    "/api/v1/shopping-lists",
    ["name", LONG.shopping],
    {},
  );
  const listed = await call("GET", `/api/v1/shopping-lists/${shopping.id}`);
  if (listed.items.length === 0) {
    await call("POST", `/api/v1/shopping-lists/${shopping.id}/items`, {
      name: LONG.product,
      quantity: LONG.quantity,
      estimated_price: LONG.price,
    });
  }
  const campaign = await named(
    "/api/v1/equipment/campaigns",
    ["name", LONG.campaign],
    { deadline: `${day(AHEAD)}T12:00:00Z` },
  );

  return {
    lot: lot.id,
    campaign: campaign.id,
    location: location.id,
    item: item.id,
    partner: customer.id,
    document: document.id,
    order: order.id,
    purchase: purchase.id,
    asset: asset.id,
    booking: booking.id,
    recipe: recipe.id,
    mealPlan: mealPlan.id,
    bom: bom.id,
    production: production.id,
    stockTake: stockTake.id,
    shopping: shopping.id,
  };
}

/** Records with only what the API insists on, and their ids. */
async function seedEmpty({ call, list }) {
  const bare = async (path, name, body = {}) =>
    (await list(`${path}?search=${name}`)).find((row) => row.name === name) ??
    (await call("POST", path, { name, ...body }));
  const { id: location_id } = (await list("/api/v1/locations")).find(
    (row) => row.name !== LONG.location,
  );
  const item = await bare("/api/v1/items", "Twine", {
    location_id,
    quantity: 0,
  });
  const partner = await bare("/api/v1/partners", "Jo", { type: "CUSTOMER" });
  const recipe = await bare("/api/v1/recipes", "Tea");
  return {
    emptyItem: item.id,
    emptyPartner: partner.id,
    emptyRecipe: recipe.id,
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
  "/inventory/items/:emptyItem",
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
  "/partners/:emptyPartner",
  "/warehouse/all",
  "/warehouse/todo",
  "/warehouse/board",
  "/warehouse/approvals",
  "/warehouse/history",
  "/warehouse/register",
  "/warehouse/requests",
  "/warehouse/scan",
  "/warehouse/receive",
  "/warehouse/issue",
  "/warehouse/move",
  "/warehouse/templates",
  "/warehouse/putaway-rules",
  "/warehouse/location-settings",
  "/warehouse/occupancy",
  "/warehouse/occupancy/:location",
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
  "/rentals/requests",
  "/rentals/customer-page",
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
  "/equipment/inspections",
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
  "/maker/production/new",
  "/maker/production/:production",
  "/maker/production/:production/record",
  "/maker/settings",
  "/recipes",
  "/recipes/new",
  "/recipes/:recipe",
  "/recipes/:recipe/edit",
  "/recipes/:emptyRecipe",
  "/recipes/:emptyRecipe/edit",
  "/recipes/meal-planner",
  "/recipes/meal-planner/:mealPlan",
  "/recipes/unlinked-ingredients",
  "/recipes/ingredient-data",
  "/recipes/settings",
  "/shopping-lists",
  "/shopping-lists/:shopping",
  "/approvals",
  "/approvals/workflows",
  "/approvals/settings",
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
 * The windows behind a screen's own buttons. `button` is the English name of the
 * button that opens the dialog or the sheet and names the window in a report;
 * `phoneButton` is the shorter name a phone gives it, where it has one.
 *
 * A window behind more than one click, or behind a button named by a record,
 * takes `press` (and `phonePress`): the steps in order, each a button's English
 * name, a pattern of it, a function that returns the element, or
 * `{ select, option }` for a choice in a native select.
 *
 * `shows` names the components the window is made of, each as `module/Name` with
 * the module whose folder holds it (`core` outside `src/modules`): two modules
 * may name a window alike. By it the screen comparison tells what is still not
 * opened.
 */
export const DIALOGS = [
  {
    path: "/inventory/items",
    button: "Import",
    shows: ["core/ImportWizardSheet"],
  },
  {
    path: "/inventory/items/:item",
    button: "Move",
    shows: ["inventory/MoveItemModal"],
  },
  {
    path: "/inventory/items/:item",
    button: "Edit",
    shows: ["inventory/ItemEditModal", "inventory/ItemEditFooter"],
  },
  {
    path: "/inventory/items/:item",
    button: "Delete",
    shows: ["inventory/DeleteReasonDialog"],
  },
  {
    // The search finds only the definition, and offers to edit it.
    path: "/inventory/items?search=Etikettenrolle",
    button: "Edit the product",
    // Waited for: the list asks the catalogue after the search has settled.
    press: [(page) => page.getByRole("button", { name: "Edit the product" })],
    shows: ["shared/ProductDefinitionSheet", "shared/DefinitionForm"],
  },
  {
    path: "/inventory/categories",
    button: "Add Category",
    shows: ["inventory/CategoryForm"],
  },
  {
    path: "/inventory/labels",
    button: "Generate Labels",
    shows: ["inventory/LabelGenerateModal"],
  },
  {
    path: "/inventory/locations",
    button: "Add location",
    shows: ["spaces/StorageWizard"],
  },
  {
    path: "/inventory/stock-takes",
    button: "New stock take",
    shows: ["stock_takes/StockTakeCreateModal"],
  },
  {
    path: "/partners",
    button: "New partner",
    phoneButton: "New",
    shows: ["partners/PartnerFormModal"],
  },
  {
    path: "/partners",
    button: "Import",
    shows: ["core/ImportWizardSheet"],
  },
  {
    path: "/partners/:partner",
    button: "Edit",
    shows: ["partners/PartnerFormModal"],
  },
  {
    path: "/warehouse/all",
    button: "Opening stock",
    shows: ["core/ImportWizardSheet"],
  },
  {
    path: "/warehouse/requests",
    button: "Ask for goods",
    shows: ["warehouse/RequestSheet"],
  },
  {
    path: "/warehouse/templates",
    button: "Add template",
    shows: ["shared/TemplateEditorModal"],
  },
  {
    path: "/warehouse/putaway-rules",
    button: "Add rule",
    shows: ["warehouse/PutawayRuleEditorDialog"],
  },
  {
    path: "/warehouse/documents/:document",
    button: "Edit",
    shows: ["warehouse/DocumentFormModal"],
  },
  {
    path: "/purchase-orders",
    button: "Create order",
    shows: ["purchase_orders/PurchaseOrderFormModal"],
  },
  {
    path: "/purchase-orders/reorder-rules",
    button: "Add rule",
    shows: ["purchase_orders/ReorderRuleFormModal"],
  },
  {
    path: "/sales/orders/:order",
    button: "Record a payment",
    shows: ["sales/PaymentSheet"],
  },
  {
    path: "/sales/orders/:order",
    button: "Add lines",
    shows: ["sales/AddLinesSheet"],
  },
  {
    path: "/sales/orders/:order",
    button: "Edit details",
    shows: ["sales/HeaderSheet"],
  },
  {
    path: "/order-link",
    button: "Issue a link",
    shows: ["order_link/PickCustomer"],
  },
  {
    path: "/rentals/kits",
    button: "New kit",
    shows: ["rentals/KitSheet"],
  },
  {
    path: "/rentals/blocks",
    button: "New block",
    shows: ["rentals/BlockSheet"],
  },
  {
    path: "/rentals/bookings/:booking",
    button: "Extend",
    shows: ["rentals/ExtendSheet"],
  },
  {
    path: "/equipment/:asset",
    button: "Check Out",
    shows: ["equipment/CheckoutModal"],
  },
  {
    path: "/equipment/inspections",
    button: "Add plan",
    shows: ["equipment/InspectionPlanSheet"],
  },
  {
    path: "/equipment/categories",
    button: "Add Category",
    phoneButton: "Add",
    shows: ["inventory/CategoryForm"],
  },
  {
    path: "/equipment/locations",
    button: "Add Location",
    phoneButton: "Add",
    shows: [],
  },
  {
    path: "/equipment/campaigns",
    button: "New attestation",
    phoneButton: "Add",
    shows: ["equipment/CreateCampaignModal"],
  },
  {
    path: "/recipes",
    button: "Import recipe",
    shows: ["recipes/ImportModal"],
  },
  {
    path: "/recipes",
    button: "New collection",
    shows: ["recipes/CollectionNameSheet"],
  },
  {
    path: "/recipes/:recipe",
    button: "Put leftovers away",
    press: [/^Cooking history/, /^Put leftovers away/],
    // On a phone the history is a row that unfolds, not a button.
    phonePress: [
      (page) => page.locator("summary", { hasText: "Cooking history" }),
      /^Put leftovers away/,
    ],
    shows: ["recipes/LeftoversSheet"],
  },
  {
    path: "/recipes/meal-planner",
    button: "New Plan",
    shows: ["recipes/MealPlannerPage"],
  },
  {
    path: "/shopping-lists",
    button: "New list",
    shows: ["shopping_lists/CreateShoppingListModal"],
  },
  {
    path: "/shopping-lists/:shopping",
    button: "Add",
    shows: ["shopping_lists/AddItemModal"],
  },
  {
    path: "/approvals/workflows",
    button: "Create Workflow",
    shows: [],
  },
  {
    path: "/settings/ai",
    button: "Add connection",
    shows: ["settings/AiConnectionFormModal"],
  },
  {
    path: "/settings/roles",
    button: "Create role",
    shows: ["settings/RolesPage"],
  },
  {
    path: "/settings/api-keys",
    button: "Generate New Key",
    shows: ["api_keys/CreateApiKeyModal"],
  },
  {
    path: "/settings/webhooks",
    button: "Add webhook",
    shows: ["webhooks/WebhookFormSheet"],
  },
  {
    path: "/inventory/items/:item",
    button: "Merge",
    press: ["Merge with another product"],
    shows: ["inventory/MergeProductSheet"],
  },
  {
    path: "/inventory/items/add",
    button: "Add category",
    shows: ["inventory/CategoryCreateModal"],
  },
  {
    path: "/inventory/categories",
    button: "Rename or remove group",
    press: [
      (page) => page.getByRole("combobox", { name: "Group" }),
      (page) => page.getByRole("option", { name: GROUP }),
      "Rename or remove this group",
    ],
    phonePress: [
      "Filters and sorting",
      { select: "Group", option: GROUP },
      "Show",
      "Rename or remove this group",
    ],
    shows: ["inventory/CategoryGroupSheet"],
  },
  {
    path: "/purchase-orders/pricelist",
    button: "Add price",
    press: [
      (page) => page.locator("#pricelist-supplier"),
      (page) => page.getByRole("option", { name: /^Przedsiębiorstwo/ }),
      "Add price",
    ],
    shows: ["purchase_orders/PricelistFormModal"],
  },
  {
    path: "/maker/recipes/:bom",
    button: "Edit product",
    press: [/^Edit product QA Product/],
    phonePress: [
      (page) => page.getByRole("button", { name: /^QA Product/ }),
      /^Edit product QA Product/,
    ],
    shows: ["shared/ProductDefinitionSheet"],
  },
  {
    path: "/equipment/inspections",
    button: "Record inspection",
    // A plan's button starts with these words on a wide screen and ends with
    // them on a phone, where the whole row is the button.
    press: [/Record inspection/],
    shows: ["equipment/RecordInspectionSheet"],
  },
  {
    path: "/partners/:partner",
    button: "Edit terms",
    press: [salesTab, under("Terms", "Edit")],
    shows: ["sales/TermsForm"],
  },
  {
    path: "/partners/:partner",
    button: "New standing order",
    press: [salesTab, "New standing order"],
    shows: ["sales/StandingSheet"],
  },
  {
    path: "/sales/prices",
    button: "Edit price list",
    press: [
      (page) => page.getByText("Price lists", { exact: true }),
      /^Edit the list /,
    ],
    shows: ["sales/EditListSheet"],
  },
  {
    path: "/sales/orders/:order",
    button: "Edit line",
    press: [/^Edit line /],
    phonePress: [
      (page) => page.getByRole("button", { name: /typed by hand/ }),
      /^Edit line /,
    ],
    shows: ["sales/LineSheet"],
  },
  {
    path: "/sales/orders/:order",
    button: "Cancel the order",
    shows: ["sales/EndSheet"],
  },
  {
    path: "/sales/orders/:offer",
    button: "Confirm",
    shows: ["sales/ConfirmSheet"],
  },
  {
    path: "/sales/orders/:shipped",
    button: "Record a return",
    shows: ["sales/ReturnSheet"],
  },
  {
    path: "/sales/orders/:shipped",
    button: "Enter invoice number",
    phonePress: [
      (page) => page.getByRole("button", { name: /Ready to invoice/ }),
      "Enter invoice number",
    ],
    shows: ["sales/NumberSheet"],
  },
  {
    path: "/sales/orders/:short",
    button: "Find a source",
    press: [/^Find a source for /],
    shows: ["sales/PromiseSheet", "sales/PromiseForm"],
  },
  {
    path: "/sales/orders/:incoming",
    button: "Refuse",
    shows: ["sales/RefuseSheet"],
  },
  {
    path: "/sales/orders/:incoming",
    button: "Add delivery",
    shows: ["sales/DeliverySheet"],
  },
  {
    path: "/settings/roles",
    button: "Edit permissions",
    press: ["Edit"],
    phonePress: [/^Lagerleitung Kühlhaus/],
    shows: ["settings/RolePermissionsSheet"],
  },
];

/** What a visitor with no account meets. The order link adds its own page. */
export const SIGNED_OUT = [
  "/login",
  "/register",
  "/forgot-password",
  "/privacy",
];
