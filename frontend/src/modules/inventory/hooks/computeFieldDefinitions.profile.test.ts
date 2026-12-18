import { describe, it, expect } from "vitest";
import { computeFieldDefinitions } from "./computeFieldDefinitions";
import { buildSubmissionPayload } from "./buildSubmissionPayload";
import { makeStorageSummary } from "@/test/factories/storage";
import type { StorageLocationSummary } from "@/types";

const baseContext = {
  selectedCategory: undefined,
  selectedStorage: undefined,
  uomCategoryName: null,
} as const;

/**
 * The stats module's "Show inventory value" switch decides whether aggregated
 * stock value is on screen. Where it is off (the home profile presets it so),
 * the purchase price is not offered on its own: a home form stays short. The
 * price of one product still follows the field rules, so a location that
 * tracks Price — itself or on a level above — gets the field. Where the
 * switch is on the field is offered whatever the profile.
 */
describe("computeFieldDefinitions — the purchase price and the inventory-value switch", () => {
  const priceVisible = (fields: ReturnType<typeof computeFieldDefinitions>) =>
    fields.find((f) => f.key === "purchase_price")?.visible;
  const withSwitchOff = (selectedStorage?: StorageLocationSummary) =>
    priceVisible(
      computeFieldDefinitions({
        ...baseContext,
        selectedStorage,
        showInventoryValue: false,
      }),
    );

  it("hides purchase_price where the inventory value is not shown", () => {
    expect(withSwitchOff()).toBe(false);
  });

  it("offers purchase_price where the value is shown, and by default", () => {
    expect(
      priceVisible(
        computeFieldDefinitions({ ...baseContext, showInventoryValue: true }),
      ),
    ).toBe(true);
    expect(priceVisible(computeFieldDefinitions(baseContext))).toBe(true);
  });

  it("offers it with the switch off where the location tracks Price", () => {
    const fridge = makeStorageSummary({
      name: "Fridge",
      context_schema: ["price"],
    });

    expect(withSwitchOff(fridge)).toBe(true);
  });

  it("offers it with the switch off where a level above tracks Price", () => {
    const shelf = makeStorageSummary({
      name: "Top shelf",
      inherited_context_schema: [
        { key: "price", from_id: "fridge", from_name: "Fridge" },
      ],
    });

    expect(withSwitchOff(shelf)).toBe(true);
  });

  it("keeps it hidden with the switch off where the location tracks other fields only", () => {
    const pantry = makeStorageSummary({
      name: "Pantry",
      context_schema: ["notes", "barcode"],
    });

    expect(withSwitchOff(pantry)).toBe(false);
  });

  it("keeps it hidden with the switch off where the location tracks nothing", () => {
    expect(withSwitchOff(makeStorageSummary({ context_schema: [] }))).toBe(
      false,
    );
  });

  it("leaves every other field the switch has no opinion about alone", () => {
    const shown = computeFieldDefinitions(baseContext);
    const hidden = computeFieldDefinitions({
      ...baseContext,
      showInventoryValue: false,
    });
    const visibilityByKey = (fields: typeof shown) =>
      Object.fromEntries(fields.map((f) => [f.key, f.visible]));
    const before = visibilityByKey(shown);
    const after = visibilityByKey(hidden);
    for (const key of Object.keys(before)) {
      if (key === "purchase_price") continue;
      expect(after[key]).toBe(before[key]);
    }
  });

  it("submits a filled purchase price only where the field is visible", () => {
    // The payload builder honours the same definitions the form draws: a
    // hidden field leaves the submission, so an edit leaves the stored price
    // as it was instead of clearing it.
    const formData = { name: "Milk", quantity: "1", purchase_price: "3.5" };

    const visible = buildSubmissionPayload(
      formData,
      computeFieldDefinitions(baseContext),
    );
    expect(visible.purchase_price).toBe(3.5);

    const hidden = buildSubmissionPayload(
      formData,
      computeFieldDefinitions({ ...baseContext, showInventoryValue: false }),
    );
    expect("purchase_price" in hidden).toBe(false);

    const asked = buildSubmissionPayload(
      formData,
      computeFieldDefinitions({
        ...baseContext,
        selectedStorage: makeStorageSummary({ context_schema: ["price"] }),
        showInventoryValue: false,
      }),
    );
    expect(asked.purchase_price).toBe(3.5);
  });
});

/**
 * A receiving or picking terminal finds a product by its code, and the
 * product form is where a worker gives it one. Nothing but a location that
 * lists the fields it tracks may take the field away.
 */
describe("computeFieldDefinitions — the product code", () => {
  const barcodeVisible = (fields: ReturnType<typeof computeFieldDefinitions>) =>
    fields.find((f) => f.key === "barcode")?.visible;

  it("offers the barcode field whether or not stock value is shown", () => {
    for (const showInventoryValue of [true, false]) {
      expect(
        barcodeVisible(
          computeFieldDefinitions({ ...baseContext, showInventoryValue }),
        ),
      ).toBe(true);
    }
  });

  it("offers it in a location that tracks no fields of its own", () => {
    const storage = {
      id: "sl-1",
      name: "Main warehouse",
      context_schema: [],
    } as unknown as StorageLocationSummary;
    const fields = computeFieldDefinitions({
      ...baseContext,
      selectedStorage: storage,
    });
    expect(barcodeVisible(fields)).toBe(true);
  });
});

/**
 * A category the user made carries no context of its own. In a workspace whose
 * profile says what kind of things it holds, that profile speaks for it: a
 * cable is not asked for a freeze date.
 */
describe("computeFieldDefinitions — a category with no context takes the profile's", () => {
  const madeByUser = {
    id: "cat-cables",
    name: "Cables",
    context_tag: null,
    field_definitions: [],
  } as unknown as NonNullable<
    Parameters<typeof computeFieldDefinitions>[0]["selectedCategory"]
  >;
  const visible = (
    fields: ReturnType<typeof computeFieldDefinitions>,
    key: string,
  ) => fields.find((f) => f.key === key)?.visible;

  it("hides the food dates under an equipment profile", () => {
    const fields = computeFieldDefinitions({
      ...baseContext,
      selectedCategory: madeByUser,
      profileContext: "equipment",
    });

    expect(visible(fields, "freeze_date")).toBe(false);
    expect(visible(fields, "expiry_date")).toBe(false);
  });

  it("offers them where the profile names no context", () => {
    const fields = computeFieldDefinitions({
      ...baseContext,
      selectedCategory: madeByUser,
    });

    expect(visible(fields, "freeze_date")).toBe(true);
    expect(visible(fields, "expiry_date")).toBe(true);
  });
});
