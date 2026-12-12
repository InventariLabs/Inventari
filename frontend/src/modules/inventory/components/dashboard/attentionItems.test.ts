import { describe, it, expect } from "vitest";
import type { TFunction } from "i18next";
import type { Item, LowStockProduct } from "@/types";
import { partialPackage } from "@/utils/partialPackage";
import { toAttentionItems } from "@/modules/inventory/components/dashboard/attentionItems";
import type { AttentionGroup } from "@/modules/inventory/hooks/useDashboardAttention";
import { buildItem } from "@/test/factories/item";

// The keys are echoed with their values, so the test reads what the row says
// without depending on a locale file.
const t = ((key: string, opts?: Record<string, string>) =>
  `${key}${opts ? ` ${JSON.stringify(opts)}` : ""}`) as unknown as TFunction;

const none = () => null;

function product(over: Partial<LowStockProduct>): LowStockProduct {
  return {
    template_id: "t-1",
    name: "Spaghetti",
    on_hand: 0,
    minimum: 1,
    item_id: "i-1",
    uom_symbol: null,
    ...over,
  };
}

describe("toAttentionItems — dated records", () => {
  it("links to the record's date, which is why the row is on the card", () => {
    const record = buildItem({
      id: "i-7",
      name: "Cottage Cheese",
      location_id: "l-1",
      expiry_date: "2026-10-29",
      quantity: "10",
    });
    const [row] = toAttentionItems(
      [{ key: "g-1", kind: "expired", items: [record] }] as AttentionGroup[],
      () => undefined,
      [],
      t,
      none,
    );
    expect(row.href).toBe("/inventory/items?open=i-7&at=expiry");
  });

  it("names the place the way the place is read elsewhere, by its path", () => {
    const record = buildItem({
      id: "i-7",
      name: "Cottage Cheese",
      location_id: "l-1",
      expiry_date: "2026-10-29",
      quantity: "10",
    });
    const [row] = toAttentionItems(
      [{ key: "g-1", kind: "expired", items: [record] }] as AttentionGroup[],
      (id) => (id === "l-1" ? "Kitchen → Fridge B" : undefined),
      [],
      t,
      none,
    );
    expect(row.where).toBe("Kitchen → Fridge B");
  });
});

describe("toAttentionItems — short products", () => {
  it("says a used-up product has none left, against its minimum", () => {
    const [row] = toAttentionItems([], () => undefined, [product({})], t, none);
    expect(row).toMatchObject({
      id: "low:t-1",
      severity: "low",
      title: "Spaghetti",
      href: "/inventory/items/i-1",
    });
    expect(row.reason).toContain("dashboard.attention.out");
    expect(row.reason).toContain('"minimum":"1"');
    // Where its last record went is bookkeeping, not part of the answer.
    expect(row.where).toBeUndefined();
  });

  it("gives what is on the shelf against the minimum for a product in stock", () => {
    const [row] = toAttentionItems(
      [],
      () => undefined,
      [product({ on_hand: 3, minimum: 10, name: "Rice" })],
      t,
      none,
    );
    expect(row.reason).toContain("dashboard.attention.low");
    expect(row.reason).toContain('"quantity":"3"');
    expect(row.reason).toContain('"minimum":"10"');
  });

  it("opens the product's own page, used up or not", () => {
    const [row] = toAttentionItems(
      [],
      () => undefined,
      [product({ on_hand: 0, item_id: "i-9" })],
      t,
      none,
    );
    expect(row.href).toBe("/inventory/items/i-9");
  });

  it("falls back to the list for a product with no record", () => {
    const [row] = toAttentionItems(
      [],
      () => undefined,
      [product({ item_id: null })],
      t,
      none,
    );
    expect(row.href).toBe("/inventory/items");
  });
});

describe("toAttentionItems — a product that is both dated and short", () => {
  // A day ahead, read from the clock: a fixed date becomes "the past" one
  // day and the row would stop being the expiring one this test is about.
  const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const record = (id: string, name: string, template: string) =>
    buildItem({
      id,
      name,
      template_id: template,
      expiry_date: soon,
      location_id: "loc-1",
      quantity: "1",
    });
  const group = (kind: "expired" | "expiring", item: Item): AttentionGroup => ({
    key: `${kind}:${item.id}`,
    kind,
    items: [item],
  });

  it("keeps one row per counted record, both reasons on it", () => {
    // Five records need attention; milk is both expiring and short. Before
    // the rows were built, milk took two of them and rice, the fifth counted
    // record, fell off the card.
    const milk = record("i-milk", "Milk", "t-milk");
    const yoghurt = record("i-yoghurt", "Yoghurt", "t-yoghurt");
    const cream = record("i-cream", "Cream", "t-cream");
    const butter = record("i-butter", "Butter", "t-butter");
    const rows = toAttentionItems(
      [
        group("expired", yoghurt),
        group("expired", cream),
        group("expiring", milk),
        group("expiring", butter),
      ],
      () => "Fridge",
      [
        product({
          template_id: "t-milk",
          name: "Milk",
          item_id: "i-milk",
          on_hand: 1,
          minimum: 3,
        }),
        product({
          template_id: "t-rice",
          name: "Rice",
          item_id: "i-rice",
          on_hand: 1,
          minimum: 2,
        }),
      ],
      t,
      none,
    );

    expect(rows).toHaveLength(5);
    const milkRows = rows.filter((row) => row.title === "Milk");
    expect(milkRows).toHaveLength(1);
    expect(milkRows[0].reason).toContain("common:dashboard.attention.expiring");
    expect(milkRows[0].reason).toContain("common:dashboard.attention.low");
    expect(rows.some((row) => row.title === "Rice")).toBe(true);
  });
});

describe("toAttentionItems — a short product's records", () => {
  it("gives each carton of a short product its own row", () => {
    const carton = (id: string, location: string) =>
      buildItem({
        id,
        name: "Milk",
        template_id: "t-milk",
        location_id: location,
        // A year out, read from the clock: only the threshold puts this
        // carton on the card, whatever day the test runs.
        expiry_date: new Date(Date.now() + 365 * 86_400_000)
          .toISOString()
          .slice(0, 10),
        quantity: "1",
      });
    const rows = toAttentionItems(
      [
        { key: "low:i-a", kind: "low", items: [carton("i-a", "l-1")] },
        { key: "low:i-b", kind: "low", items: [carton("i-b", "l-2")] },
      ] as AttentionGroup[],
      (id) => (id === "l-1" ? "Fridge" : "Freezer"),
      [
        product({
          template_id: "t-milk",
          name: "Milk",
          on_hand: 2,
          minimum: 3,
        }),
      ],
      t,
      none,
    );
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.id)).toEqual(["low:i-a", "low:i-b"]);
    expect(rows.map((row) => row.where)).toEqual(["Fridge", "Freezer"]);
    expect(rows[0].reason).toContain("dashboard.attention.low");
    expect(rows[1].href).toBe("/inventory/items/i-b");
  });

  it("does not name the Consumed place a used-up record was filed in", () => {
    // Using up the last rice files its record under the virtual Consumed
    // place. That is where the record went, not where the product stands, so
    // the row says what is left against the minimum and names no place.
    const usedUp = buildItem({
      id: "i-rice",
      name: "Rice",
      template_id: "t-rice",
      location_id: "consumed",
      quantity: "0.0000",
    });
    const [row] = toAttentionItems(
      [{ key: "low:i-rice", kind: "low", items: [usedUp] }] as AttentionGroup[],
      () => "Consumed (Virtual)",
      [
        product({
          template_id: "t-rice",
          name: "Rice",
          on_hand: 0,
          minimum: 2,
          item_id: "i-rice",
        }),
      ],
      t,
      none,
    );
    expect(row.reason).toContain("dashboard.attention.out");
    expect(row.where).toBeUndefined();
  });

  it("still says a short product is short when its product entry is missing", () => {
    const [row] = toAttentionItems(
      [
        {
          key: "low:i-a",
          kind: "low",
          items: [
            buildItem({
              id: "i-a",
              name: "Milk",
              template_id: "t-milk",
              location_id: "l-1",
            }),
          ],
        },
      ] as AttentionGroup[],
      () => undefined,
      [],
      t,
      none,
    );
    expect(row.reason).toBe("common:dashboard.attention.lowStock");
  });
});

describe("toAttentionItems — a product held as two records", () => {
  // Cooking 500 ml out of three 1 l cartons leaves two records of one
  // product with the same expiry: both counted in pieces, 2 and 0.5, on a
  // card that says a piece holds 1 l.
  const record = (id: string, quantity: string) =>
    buildItem({
      id,
      name: "Milk 3.2% 1 l",
      expiry_date: "2026-10-31",
      location_id: "loc-1",
      quantity,
      uom: {
        id: "pcs",
        symbol: "pcs",
        name: "Piece",
        rounding: "1",
        category_name: "Unit",
      },
    });
  const group = (item: Item): AttentionGroup => ({
    key: `expiring:${item.id}`,
    kind: "expiring",
    items: [item],
  });
  const litre = (item: Item) =>
    partialPackage({
      quantity: item.quantity,
      uom: item.uom,
      pieceMeasure: { value: 1, symbol: "l" },
    });

  it("tells the two rows apart, the half carton as the list reads it", () => {
    const rows = toAttentionItems(
      [group(record("a", "2.0000")), group(record("b", "0.5000"))],
      () => undefined,
      [],
      t,
      litre,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].title).toBe(rows[1].title);
    expect(rows[0].reason).not.toBe(rows[1].reason);
    expect(rows[0].reason).toContain('"quantity":"2 ');
    expect(rows[1].reason).toContain("common:partialPackage.left");
    expect(rows[1].reason).not.toContain("pcs");
  });
});
