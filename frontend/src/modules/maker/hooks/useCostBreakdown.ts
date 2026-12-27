import { useQuery } from "@tanstack/react-query";
import { breakdownApi } from "@/modules/maker/api/breakdown";
import { queryKeys } from "@/hooks/queries/keys";

/**
 * Read-only cost breakdown for a template at qty. Pass `recipeId` for the
 * formula an order actually runs; without it the template's default answers,
 * which is a different one once a product has several.
 */
export function useCostBreakdown(
  templateId: string | undefined,
  qty: string,
  recipeId?: string | null,
  orderId?: string,
) {
  return useQuery({
    queryKey: templateId
      ? queryKeys.maker.breakdown(templateId, qty, recipeId, orderId)
      : queryKeys.maker.breakdownNoop,
    queryFn: () =>
      breakdownApi.forTemplate(templateId as string, qty, recipeId, orderId),
    enabled: !!templateId && Number(qty) > 0,
  });
}
