import { InlineQueryError, StaleRecordNotice } from "@/module-sdk";
import { ProductionStockMovesTable } from "@/modules/maker/components/ProductionStockMovesTable";
import { useOrderStockMoves } from "@/modules/maker/hooks/useProduction";

/**
 * The run's stock movements. Reads its own list, so a failed read is said here
 * rather than looking like a run that moved nothing.
 */
export function OrderStockMoves({
  orderId,
  empty,
}: {
  orderId: string | undefined;
  /**
   * The caller has its own heading and is opened for the movements: this is
   * said when there are none.
   */
  empty?: string;
}) {
  const {
    data: stockMoves,
    isError,
    error,
    refetch,
  } = useOrderStockMoves(orderId);
  if (isError && !stockMoves) {
    return <InlineQueryError error={error} onRetry={() => void refetch()} />;
  }
  if (!stockMoves?.length) {
    return empty && stockMoves ? (
      <p className="text-sm text-on-muted">{empty}</p>
    ) : null;
  }
  return (
    <>
      <StaleRecordNotice error={error} onRetry={() => void refetch()} />
      <ProductionStockMovesTable
        stockMoves={stockMoves}
        bare={empty !== undefined}
      />
    </>
  );
}
