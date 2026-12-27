import { useQuery } from "@tanstack/react-query";
import { productTemplatesApi } from "@/lib/api/productTemplates";
import { queryKeys } from "@/hooks/queries/keys";

/**
 * How much of a product the organization holds, for the screen that sets its low-stock
 * threshold: one per product, so it must be measured against the whole, not one record.
 * The sum is the backend's (as on the dashboard tile and in purchasing), not recomputed
 * from the rows a list shows.
 */
export function useProductTemplateStock(templateId: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.productTemplates.stock(templateId ?? ""),
    queryFn: () => productTemplatesApi.getStock(templateId as string),
    enabled: !!templateId,
  });
}
