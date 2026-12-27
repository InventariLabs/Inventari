import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { itemsApi } from "@/lib/api/items";
import { productTemplatesApi } from "@/lib/api/productTemplates";
import { queryKeys } from "@/hooks/queries/keys";
import { allForbidden } from "@/lib/errors";
import { categoryLabel, unitLabel } from "@/lib/i18nHelpers";
import { productCode } from "@/types/inventory";
import { formatQuantityLocale } from "@/utils/formatters";
import { moduleRegistry } from "@/lib/moduleRegistry";
import type { Item } from "@/types";
import type { SearchResult } from "@/lib/moduleRegistry";
import type { TranslateFn } from "@/types/i18n";

/**
 * Where the typed string hit the record, best field first. The fields are the
 * backend matcher's: name, brand, the codes (the template's product code
 * included), the serial. "unattributed" is a hit on something the wire does
 * not hold.
 */
type MatchField = "name" | "brand" | "code" | "serial" | "unattributed";

interface ItemMatch {
  rank: number;
  field: MatchField;
}

/** A name typed from its beginning is the hit the reader meant; a name
 *  carrying the string somewhere in the middle is the runner-up. */
const NAME_PREFIX_RANK = 0;
const NAME_CONTAINS_RANK = 1;
const BRAND_RANK = 2;
const CODE_RANK = 3;
const SERIAL_RANK = 4;
const UNATTRIBUTED_RANK = 5;

export function matchOf(item: Item, query: string): ItemMatch {
  const q = query.trim().toLowerCase();
  const contains = (value: string | null | undefined) =>
    !!value && value.toLowerCase().includes(q);
  if (contains(item.name)) {
    return {
      rank: item.name.toLowerCase().startsWith(q)
        ? NAME_PREFIX_RANK
        : NAME_CONTAINS_RANK,
      field: "name",
    };
  }
  if (contains(item.brand)) return { rank: BRAND_RANK, field: "brand" };
  if (
    contains(item.barcode) ||
    contains(item.label_code) ||
    contains(item.template?.barcode) ||
    item.template?.extra_barcodes?.some(contains)
  ) {
    return { rank: CODE_RANK, field: "code" };
  }
  if (contains(item.serial_number)) {
    return { rank: SERIAL_RANK, field: "serial" };
  }
  return { rank: UNATTRIBUTED_RANK, field: "unattributed" };
}

/**
 * Name hits before brand hits, brand before codes, codes before serials. The
 * sort is stable, so the server's own order is kept inside a rank.
 */
export function rankItemsByRelevance(items: Item[], query: string): Item[] {
  return items
    .map((item) => ({ item, match: matchOf(item, query) }))
    .sort((a, b) => a.match.rank - b.match.rank)
    .map((entry) => entry.item);
}

/** What the record hit on, when that is not its name: a brand match next to a
 * name the query barely touches would read like a wrong answer. */
function matchReason(
  field: MatchField,
  item: Item,
  query: string,
  t: TranslateFn,
): string | undefined {
  const q = query.trim().toLowerCase();
  const said = (value: string | null | undefined) =>
    !!value && value.toLowerCase().includes(q);
  if (field === "brand" && item.brand) {
    return t("commandPalette.matchedByBrand", { value: item.brand });
  }
  if (field === "code") {
    // A record can carry several codes; the reason names the one the reader's
    // string hit, not the first that is filled.
    const value = [
      item.barcode,
      item.label_code,
      item.template?.barcode,
      ...(item.template?.extra_barcodes ?? []),
    ].find(said);
    if (value) return t("commandPalette.matchedByCode", { value });
  }
  if (field === "serial" && item.serial_number) {
    return t("commandPalette.matchedBySerial", { value: item.serial_number });
  }
  return undefined;
}

/** Exported for the palette's tests. */
export function itemToResult(
  item: Item,
  t: TranslateFn,
  query: string,
): SearchResult {
  const { field } = matchOf(item, query);
  const reason = matchReason(field, item, query, t);

  return {
    id: `item-${item.id}`,
    title: item.name,
    subtitle:
      reason ?? (usedUp(item) ? t("usedUpRecord") : identityLine(item, t)),
    path: `/inventory/items/${item.id}`,
    module: "inventory",
  };
}

/** A product's whole stock: the backend's sum over every record of it, not
 *  only those the search window held. */
export interface ProductTotal {
  quantity: string;
  uom: string | null;
}

/** One product with every record of it that the search found. */
interface ProductHit {
  /** The best-ranked record: the one the hit opens. */
  item: Item;
  records: Item[];
}

/** A product is one hit, however many records it has. Records of one catalogue
 *  card are one product; a record with no card is its own. Ranking order is
 *  kept: a product sits where its best record did. */
function groupByProduct(items: Item[]): ProductHit[] {
  const hits = new Map<string, ProductHit>();
  for (const item of items) {
    const key = item.template_id ?? item.id;
    const hit = hits.get(key);
    if (hit) hit.records.push(item);
    else hits.set(key, { item, records: [item] });
  }
  return [...hits.values()];
}

/** How much of the product there is. The backend's sum when it was fetched,
 *  else what the found records add up to. */
function productAmount(
  hit: ProductHit,
  t: TranslateFn,
  totals: ReadonlyMap<string, ProductTotal>,
): string | undefined {
  const known = hit.item.template_id
    ? totals.get(hit.item.template_id)
    : undefined;
  if (known) {
    const amount = formatQuantityLocale(known.quantity, 3);
    const unit = unitLabel(t, known.uom);
    return unit ? `${amount} ${unit}` : amount;
  }
  const sum = hit.records.reduce((acc, r) => acc + Number(r.quantity ?? 0), 0);
  const amount = formatQuantityLocale(String(sum), 3);
  const unit = unitLabel(t, hit.item.uom?.symbol);
  return unit ? `${amount} ${unit}` : amount;
}

/** One hit per product, with its total when it has several records. Rows that
 *  would read the same (one name, one subtitle) each say how much they hold,
 *  so the reader can choose between them. */
export function itemsToResults(
  items: Item[],
  t: TranslateFn,
  query: string,
  totals: ReadonlyMap<string, ProductTotal> = new Map(),
): SearchResult[] {
  const rows = groupByProduct(items).map((hit) => {
    const result = itemToResult(hit.item, t, query);
    if (hit.records.length < 2) return { hit, result };
    const total = t("commandPalette.productTotal", {
      amount: productAmount(hit, t, totals),
      count: hit.records.length,
    });
    return {
      hit,
      result: {
        ...result,
        subtitle: matchReason(
          matchOf(hit.item, query).field,
          hit.item,
          query,
          t,
        )
          ? `${result.subtitle} · ${total}`
          : total,
      },
    };
  });
  const ties = new Map<string, number>();
  for (const { result } of rows) {
    const key = `${result.title}\u0000${result.subtitle ?? ""}`;
    ties.set(key, (ties.get(key) ?? 0) + 1);
  }
  return rows.map(({ hit, result }) => {
    const key = `${result.title}\u0000${result.subtitle ?? ""}`;
    if ((ties.get(key) ?? 1) < 2 || hit.records.length > 1) return result;
    const amount = quantityLine(hit.item, t);
    if (amount === undefined) return result;
    return {
      ...result,
      subtitle: result.subtitle ? `${result.subtitle} · ${amount}` : amount,
    };
  });
}

/** Whatever tells this record apart from another of the same name. The
 * category comes last: different records often share one. */
function identityLine(item: Item, t: TranslateFn): string | undefined {
  if (item.serial_number) return item.serial_number;
  if (item.label_code) return item.label_code;
  const code = productCode(item);
  if (code) return code;
  if (item.brand) return item.brand;
  const amount = quantityLine(item, t);
  if (amount) return amount;
  if (item.category) {
    return categoryLabel(t, item.category.code, item.category.name);
  }
  return undefined;
}

/** A record used up to zero. The products list hides it, so the palette says
 *  so instead of presenting it like stock on a shelf. */
function usedUp(item: Item): boolean {
  return Number(item.quantity) <= 0;
}

/** How much of it there is, in the record's own unit; nothing when the record
 *  names no quantity. */
function quantityLine(item: Item, t: TranslateFn): string | undefined {
  const raw = item.quantity;
  if (raw === null || raw === undefined) return undefined;
  const amount = formatQuantityLocale(String(raw), 3);
  const unit = unitLabel(t, item.uom?.symbol);
  return unit ? `${amount} ${unit}` : amount;
}

/**
 * The records stay records in the cache rather than rows: a language switch
 * must re-word the subtitle without a refetch.
 */
interface SearchHits {
  items: Item[];
  /** Whole-product sums for the products found as several records. */
  totals: ReadonlyMap<string, ProductTotal>;
  others: SearchResult[];
  /** A source that threw is not a source with nothing to say. */
  failed: boolean;
  /** Every source that threw was refused (403), not broken. */
  forbidden: boolean;
}

const NO_HITS: SearchHits = {
  items: [],
  totals: new Map(),
  others: [],
  failed: false,
  forbidden: false,
};

/** How many records the ranking chooses from. Wider than the list shows,
 *  because the server's own order can put name hits behind a pile of brand
 *  matches. */
const RANKING_WINDOW = 20;
const DISPLAY_LIMIT = 5;

async function searchAll(
  query: string,
  enabledModules: string[],
): Promise<SearchHits> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return NO_HITS;

  const errors: unknown[] = [];
  const items = enabledModules.includes("inventory")
    ? itemsApi
        .search(trimmed, RANKING_WINDOW)
        .then((found) => topProducts(rankItemsByRelevance(found, trimmed)))
        .catch((error: unknown): Item[] => {
          errors.push(error);
          return [];
        })
    : Promise.resolve<Item[]>([]);

  const providers = moduleRegistry.getSearchProviders(enabledModules);
  const others = Promise.all(
    providers.map((provider) =>
      provider(trimmed).catch((error: unknown): SearchResult[] => {
        errors.push(error);
        return [];
      }),
    ),
  );

  const [foundItems, groups] = await Promise.all([items, others]);
  return {
    items: foundItems,
    totals: await totalsOfProducts(foundItems),
    others: groups.flat(),
    failed: errors.length > 0,
    forbidden: allForbidden(errors),
  };
}

/** The records of the five best-ranked products, not the five best records: a
 *  product held in several places must not use up the list by itself. */
function topProducts(ranked: Item[]): Item[] {
  const keep = new Set<string>();
  for (const item of ranked) {
    if (keep.size >= DISPLAY_LIMIT) break;
    keep.add(item.template_id ?? item.id);
  }
  return ranked.filter((item) => keep.has(item.template_id ?? item.id));
}

/** The backend's sum for every product found as several records: the window may
 *  hold only some of them, and their total would understate the stock. A
 *  product whose sum cannot be fetched falls back to its found records. */
async function totalsOfProducts(
  items: Item[],
): Promise<ReadonlyMap<string, ProductTotal>> {
  const records = new Map<string, number>();
  for (const item of items) {
    if (item.template_id) {
      records.set(item.template_id, (records.get(item.template_id) ?? 0) + 1);
    }
  }
  const several = [...records].filter(([, n]) => n > 1).map(([id]) => id);
  const totals = new Map<string, ProductTotal>();
  await Promise.all(
    several.map((templateId) =>
      productTemplatesApi
        .getStock(templateId)
        .then((stock) =>
          totals.set(templateId, {
            quantity: stock.total_quantity,
            uom: stock.uom_symbol ?? null,
          }),
        )
        .catch(() => undefined),
    ),
  );
  return totals;
}

export function useCommandPaletteSearch(
  query: string,
  enabledModules: string[],
): {
  results: SearchResult[];
  isLoading: boolean;
  failed: boolean;
  forbidden: boolean;
} {
  const { t } = useTranslation();
  const { data = NO_HITS, isFetching } = useQuery({
    queryKey: queryKeys.commandPalette.search(query, enabledModules),
    queryFn: () => searchAll(query, enabledModules),
    enabled: query.trim().length >= 2,
    // A failed search is not kept: typing the phrase again must ask again
    // rather than replay the failure for 30 s.
    staleTime: (q) => (q.state.data?.failed ? 0 : 30_000),
  });

  const results = useMemo(() => {
    // A module's provider answers for the records it owns, at the screen they
    // live on. The core item search finds the same record, and its row would
    // open the product page, which has neither an asset's status nor its
    // holder. So the module's answer stands and the record is listed once.
    const ownedIds = new Set(
      data.others
        .map((result) => result.path.split("/").pop())
        .filter((id): id is string => Boolean(id)),
    );
    const items = itemsToResults(data.items, t, query, data.totals).filter(
      (result) => {
        const id = result.path.split("/").pop();
        return !id || !ownedIds.has(id);
      },
    );
    return [...items, ...data.others];
  }, [data, t, query]);

  return {
    results,
    isLoading: isFetching,
    failed: data.failed,
    forbidden: data.forbidden,
  };
}
