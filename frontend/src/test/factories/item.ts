import type { Item } from "@/types";

/**
 * A record as the items endpoints answer with it (`Item` on the wire), with
 * every field the contract requires. Tests override only what they are about;
 * a field the schema does not have is a type error, not a silent extra.
 */
export function buildItem(overrides: Partial<Item> = {}): Item {
  return {
    id: "item-1",
    name: "Item",
    quantity: "1",
    location_id: "loc-1",
    added_date: "2026-01-01T00:00:00Z",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    is_deleted: false,
    ...overrides,
  };
}

/** The product a record carries nested in it (`Item["template"]`). */
export function buildItemTemplate(
  overrides: Partial<NonNullable<Item["template"]>> = {},
): NonNullable<Item["template"]> {
  return {
    id: "tpl-1",
    name: "Product",
    extra_barcodes: [],
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

/** The category a record carries nested in it, a leaner shape than the DTO. */
export function buildItemCategory(
  overrides: Partial<NonNullable<Item["category"]>> = {},
): NonNullable<Item["category"]> {
  return {
    id: "cat-1",
    name: "Category",
    sort_order: null,
    field_definitions: null,
    is_active: true,
    ...overrides,
  };
}
