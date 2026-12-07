import type { TFunction } from "i18next";
import type { Item, LowStockProduct } from "@/types";
import type { AttentionItem } from "@/module-sdk";
import { formatDate, formatDecimalQty } from "@/utils/formatters";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { quantityText } from "@/modules/shared/hooks/usePartialPackage";
import type { PartialPackage } from "@/utils/partialPackage";
import type { AttentionGroup } from "@/modules/inventory/hooks/useDashboardAttention";

/**
 * The attention card's rows for the inventory overview. A row opens its
 * record in the products list, the same drawer the list itself opens.
 * `placeOf` names the place a dated record stands in, by its path: two
 * shelves with one name are two rows the reader must tell apart.
 */
export function toAttentionItems(
  groups: readonly AttentionGroup[],
  placeOf: (locationId: string) => string | undefined,
  lowProducts: readonly LowStockProduct[],
  t: TFunction,
  partialOf: (item: Item) => PartialPackage | null,
): AttentionItem[] {
  // A product can be short and hold a dated record at once (milk expiring
  // tomorrow and below its threshold). Counting it as two rows pushed the
  // fifth counted record off the card; the record's row carries both
  // reasons instead. The threshold belongs to the product, so the match is
  // the template, not the one record the short list chose to open.
  const lowByTemplate = new Map(
    lowProducts.map((product) => [product.template_id, product] as const),
  );
  const folded = new Set<string>();
  const dated = groups.map((group) => {
    const first = group.items[0];
    const where = placeOf(first.location_id);
    // The date is why the row is here, and on a phone it sits far down the
    // sheet, so the link asks for it.
    const href = `/inventory/items?open=${first.id}&at=expiry`;
    const date = formatDate(first.expiry_date);
    // A product held as two records (half a carton left after cooking) is
    // two rows; the quantity is what tells them apart, read the way the
    // products list reads it ("0.5 l left of 1 l", not "0.5 pcs.").
    const quantity = quantityText(t, first, partialOf(first));
    let reason =
      group.kind === "expired"
        ? t("common:dashboard.attention.expired", { date, quantity })
        : t("common:dashboard.attention.expiring", { date, quantity });
    const short = first.template_id
      ? lowByTemplate.get(first.template_id)
      : undefined;
    if (short) {
      folded.add(short.template_id);
      reason = `${reason} · ${lowStockReason(short, t)}`;
    }
    return {
      id: group.key,
      severity: group.kind,
      title: first.name,
      reason,
      where,
      href,
    };
  });
  return [
    ...dated,
    ...lowProducts
      .filter((product) => !folded.has(product.template_id))
      .map((product) => lowStockRow(product, t)),
  ];
}

/** Why a short product is on the card: on the shelf against the minimum. */
function lowStockReason(product: LowStockProduct, t: TFunction): string {
  const minimum = formatQuantityLocalized(
    t,
    formatDecimalQty(String(product.minimum)),
    product.uom_symbol,
  );
  return product.on_hand > 0
    ? t("common:dashboard.attention.low", {
        quantity: formatQuantityLocalized(
          t,
          formatDecimalQty(String(product.on_hand)),
          product.uom_symbol,
        ),
        minimum,
      })
    : t("common:dashboard.attention.out", { minimum });
}

/**
 * A short product is one row about the product, not about a record: what is
 * on the shelf against the minimum. A product with nothing left says so, and
 * never says where the last record went — that is bookkeeping, not an answer.
 */
function lowStockRow(product: LowStockProduct, t: TFunction): AttentionItem {
  return {
    id: `low:${product.template_id}`,
    severity: "low",
    title: product.name,
    reason: lowStockReason(product, t),
    // Used up or not, the product has its page; only a product with no
    // record at all falls back to the list.
    href: product.item_id
      ? `/inventory/items/${product.item_id}`
      : "/inventory/items",
  };
}
