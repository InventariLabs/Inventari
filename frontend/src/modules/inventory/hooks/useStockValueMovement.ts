import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import {
  stockValueMovementApi,
  type StockValueMovementQuery,
} from "../api/stockValueMovement";

/**
 * The stock's value over a period. No retry, as for stock on a date. Not asked while
 * the profile hides the value.
 */
export function useStockValueMovement(
  query: StockValueMovementQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.stockAsOf.movement(query),
    queryFn: () => stockValueMovementApi.get(query),
    enabled: enabled && Boolean(query.date_to),
    retry: false,
    staleTime: 60_000,
  });
}
