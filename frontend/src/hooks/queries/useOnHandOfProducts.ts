import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { useHasPermission } from "@/hooks/useHasPermission";
import { itemsApi } from "@/lib/api/items";

/**
 * What is on hand of each of a few products, one row per product and unit.
 * No answer for an account that may not read stock.
 */
export function useOnHandOfProducts(templateIds: string[]) {
  const canReadItems = useHasPermission("items:read");
  const ids = templateIds.join(",");
  return useQuery({
    queryKey: queryKeys.items.ofProducts(ids),
    queryFn: () =>
      itemsApi.getAll({
        template_ids: ids,
        per_product: true,
        exclude_module_contexts: false,
        limit: 100,
      }),
    enabled: canReadItems && ids !== "",
  });
}
