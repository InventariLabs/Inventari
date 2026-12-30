import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { stockMovesApi, type StockMoveFilters } from "@/lib/api/stockMoves";
import { queryKeys } from "@/hooks/queries/keys";

/**
 * One page of the movement ledger, with `keepPreviousData` so the table does not blank
 * between pages.
 */
export function useStockMoves(filters: StockMoveFilters = {}) {
  return useQuery({
    queryKey: queryKeys.stockMoves.list(filters),
    queryFn: () => stockMovesApi.list(filters),
    staleTime: 30_000,
    refetchOnWindowFocus: "always",
    placeholderData: keepPreviousData,
  });
}
