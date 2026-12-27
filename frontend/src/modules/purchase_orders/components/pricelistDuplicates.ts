import type { PartnerPricelist } from "../api/pricelist";

/**
 * Entries with the same supplier, product, dates and minimum quantity, and which
 * one `get_best_price_async` takes (the cheapest). The API refuses new
 * duplicates; this flags pairs already stored.
 */
export interface DuplicateVerdict {
  /** Ids of every entry that shares its key with another. */
  shadowed: Set<string>;
  /** Ids of the entry procurement actually reads, one per duplicated key. */
  effective: Set<string>;
}

function key(entry: PartnerPricelist): string {
  return [
    entry.product_template_id,
    entry.valid_from,
    entry.valid_to ?? "",
    entry.min_quantity ?? "",
  ].join("|");
}

export function findDuplicates(entries: PartnerPricelist[]): DuplicateVerdict {
  const groups = new Map<string, PartnerPricelist[]>();
  for (const entry of entries) {
    const k = key(entry);
    const group = groups.get(k);
    if (group) group.push(entry);
    else groups.set(k, [entry]);
  }

  const shadowed = new Set<string>();
  const effective = new Set<string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // Lowest price wins because the query does so, not because it is right.
    const winner = group.reduce((best, entry) =>
      Number(entry.unit_price) < Number(best.unit_price) ? entry : best,
    );
    effective.add(winner.id);
    for (const entry of group) {
      if (entry.id !== winner.id) shadowed.add(entry.id);
    }
  }
  return { shadowed, effective };
}
