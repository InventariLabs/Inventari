import { useItems } from "@/modules/inventory/hooks/useItems";
import {
  eatFirstOf,
  inUseOrder,
  packTotal,
} from "@/modules/inventory/lib/packs";
import { useUoms } from "@/modules/shared/hooks/useUoms";
import type { Item } from "@/types";
import { toAmount } from "@/utils/formatters";

/** More packs of one product than a home is ever to hold. */
const PACKS_AT_MOST = 100;

/**
 * The packs on hand of the product a record is of, in the order to use them,
 * with their total in the record's unit and the units a pack may be said in.
 * Only what is counted the same way adds up: a product kept both by weight and
 * by the piece is two.
 */
export function useProductPacks(item: Item) {
  const query = useItems({
    template_ids: item.template_id ?? undefined,
    exclude_module_contexts: false,
    limit: PACKS_AT_MOST,
  });
  const { data: categories } = useUoms();
  const packs = inUseOrder(
    (query.data?.items ?? []).filter(
      (pack) =>
        pack.uom?.category_name === item.uom?.category_name &&
        (toAmount(pack.quantity) ?? 0) > 0,
    ),
  );
  const units =
    categories?.find((c) => c.name === item.uom?.category_name)?.uoms ?? [];

  return {
    packs,
    eatFirst: eatFirstOf(packs),
    total: packTotal(packs, categories, item.uom_id),
    units,
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
  };
}
