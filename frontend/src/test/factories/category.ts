import type { CategoryDTO } from "@/types";

/**
 * A category as the categories endpoints answer with it (`CategoryDTO` on the
 * wire), with every field the contract requires.
 */
export function buildCategory(
  overrides: Partial<CategoryDTO> = {},
): CategoryDTO {
  return {
    id: "cat-1",
    name: "Category",
    is_active: true,
    is_module_owned: false,
    ...overrides,
  };
}
