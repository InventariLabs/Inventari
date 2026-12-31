// @vitest-environment node
import { describe, expect, it } from "vitest";

import i18n from "@/test/mocks/i18n";
import type { TranslateFn } from "@/types/i18n";
import type { CategoryDTO, Item } from "@/types";

import { groupItemsByCategory } from "./groupItemsByCategory";
import { buildCategory } from "@/test/factories/category";
import { buildItem, buildItemCategory } from "@/test/factories/item";

const t = i18n.t.bind(i18n) as unknown as TranslateFn;

function category(overrides: Partial<CategoryDTO> = {}): CategoryDTO {
  return buildCategory({
    id: "cat-deli",
    name: "Deli",
    code: "deli",
    ...overrides,
  });
}

/** A record filed under `filed`, carrying it nested as the wire does. */
function item({ id, name, code }: CategoryDTO): Item {
  return buildItem({
    id: "i-1",
    category_id: id,
    category: buildItemCategory({ id, name, code }),
  });
}

describe("groupItemsByCategory", () => {
  it("names a group header the way the picker does", () => {
    // A group header uses the name the picker shows: the raw record name and
    // the localized row name would be two words for one category on one screen.
    const deli = category();
    const groups = groupItemsByCategory([item(deli)], [deli], "No category", t);
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe("Cold cuts");
  });

  it("keeps a code-less category's own name", () => {
    const homemade = category({ code: null, name: "Homemade sauces" });
    const groups = groupItemsByCategory(
      [item(homemade)],
      [homemade],
      "No category",
      t,
    );
    expect(groups[0].label).toBe("Homemade sauces");
  });
});
