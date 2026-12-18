import type { ShoppingListItem } from "@/modules/shopping_lists/types/shopping";

/**
 * A shopping list item as the shopping list endpoints answer with it, with
 * every field the contract requires. Tests override only what they are about.
 */
export function buildShoppingListItem(
  overrides: Partial<ShoppingListItem> = {},
): ShoppingListItem {
  return {
    id: "item-1",
    shopping_list_id: "list-1",
    name: "Milk",
    quantity: "1",
    priority: 0,
    source: "manual",
    is_purchased: false,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}
