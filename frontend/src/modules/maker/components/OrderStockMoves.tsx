import { InlineQueryError, StaleRecordNotice } from "@/module-sdk";
import { ProductionStockMovesTable } from "@/modules/maker/components/ProductionStockMovesTable";
import { useOrderStockMoves } from "@/modules/maker/hooks/useProduction";

/**
 * The run's stock movements. Reads its own list, so a failed read is said
 * beside the table that is missing rather than left looking like a run that
 * moved nothing.
 */
export function OrderStockMoves({ orderId }: { orderId: string | undefined }) {
  const {
    data: stockMoves,
    isError,
    error,
    refetch,
  } = useOrderStockMoves(orderId);
  if (isError && !stockMoves) {
    return <InlineQueryError error={error} onRetry={() => void refetch()} />;
  }
  if (!stockMoves?.length) return null;
  return (
    <>
      <StaleRecordNotice error={error} onRetry={() => void refetch()} />
      <ProductionStockMovesTable stockMoves={stockMoves} />
    </>
  );
}
