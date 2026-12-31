import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { productionApi } from "@/modules/maker/api/production";
import { queryKeys } from "@/hooks/queries/keys";
import { invalidation } from "@/lib/api/invalidation";
import { useAppMutation } from "@/lib/api/mutationFactory";
import type {
  ProductionOrder,
  ProductionOrderComplete,
  ProductionMadeCreateInput,
  ProductionOrderCreateInput,
  ProductionOrderFinish,
  ProductionOrderStart,
  ProductionPortionCreate,
  ProductionStartedCreateInput,
  ProductionStepTick,
  ProductionOrderUpdate,
  ProductionPreviewInput,
  ProductionStatus,
} from "@/modules/maker/types/maker";

interface ListParams {
  output_template_id?: string;
  status?: ProductionStatus;
  sort?: string;
  date_from?: string;
  date_to?: string;
  planned_from?: string;
  planned_to?: string;
  skip?: number;
  limit?: number;
}

export function useProductionOrders(
  params?: ListParams,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: queryKeys.maker.productionList(params),
    queryFn: () => productionApi.list(params),
    placeholderData: (prev) => prev,
    enabled: options?.enabled ?? true,
  });
}

export function useProductionOrder(orderId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.maker.productionDetail(orderId ?? ""),
    queryFn: () => productionApi.get(orderId as string),
    enabled: !!orderId,
  });
}

export function useOrderStockMoves(orderId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.maker.productionStockMoves(orderId),
    queryFn: () => productionApi.getStockMoves(orderId as string),
    enabled: !!orderId,
  });
}

export function useCreateProductionOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: ProductionOrderCreateInput) =>
      productionApi.create(data),
    onSuccess: () => {
      invalidation.maker(queryClient);
    },
  });
}

/** The production sheet's live preview; idle until the form names a run. */
export function useProductionPreview(payload: ProductionPreviewInput | null) {
  return useQuery({
    queryKey: queryKeys.maker.productionPreview(payload),
    queryFn: () => productionApi.preview(payload as ProductionPreviewInput),
    enabled: payload !== null,
    placeholderData: (prev) => prev,
  });
}

export function useRecordMadeProduction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: ProductionMadeCreateInput) =>
      productionApi.recordMade(data),
    onSuccess: (order: ProductionOrder) => {
      invalidation.maker(queryClient, order.id);
      // The run wrote stock, as a completion does.
      invalidation.items(queryClient);
      queryClient.invalidateQueries({ queryKey: queryKeys.stockQuants.all });
    },
  });
}

/** A run begun as it is opened: created, its ingredients taken, in one step. */
export function useStartNewProduction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: ProductionStartedCreateInput) =>
      productionApi.startNew(data),
    onSuccess: (order: ProductionOrder) =>
      refreshAfterStockWrite(queryClient, order),
  });
}

export function useAddShortagesToShoppingList() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: ProductionOrderCreateInput) =>
      productionApi.shortagesToShoppingList(data),
    onSuccess: () => {
      invalidation.shoppingLists(queryClient);
    },
  });
}

export function useUpdateProductionOrder(errorFallback?: string) {
  return useAppMutation<
    ProductionOrder,
    { orderId: string; data: ProductionOrderUpdate }
  >(
    ({ orderId, data }) => productionApi.update(orderId, data),
    (qc, order) => {
      invalidation.maker(qc, order.id);
    },
    { errorFallback },
  );
}

export function useDuplicateProductionOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) => productionApi.duplicate(orderId),
    onSuccess: () => {
      invalidation.maker(queryClient);
    },
  });
}

/**
 * A step is refused when the run has moved on since the page read it, so a
 * refusal reads the run again.
 */
function rereadRefused(queryClient: ReturnType<typeof useQueryClient>) {
  return (_error: unknown, { orderId }: { orderId: string }) => {
    invalidation.maker(queryClient, orderId);
  };
}

export function useCompleteProduction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      orderId,
      data,
    }: {
      orderId: string;
      data?: ProductionOrderComplete;
    }) => productionApi.complete(orderId, data),
    onError: rereadRefused(queryClient),
    onSuccess: (order: ProductionOrder) => {
      invalidation.maker(queryClient, order.id);
      // Completing a run writes stock, so the stock screens are refreshed as
      // after a document.
      invalidation.items(queryClient);
      queryClient.invalidateQueries({ queryKey: queryKeys.stockQuants.all });
    },
  });
}

/**
 * What a run that writes stock refreshes: the run, the records and the quants.
 */
function refreshAfterStockWrite(
  queryClient: ReturnType<typeof useQueryClient>,
  order: ProductionOrder,
) {
  invalidation.maker(queryClient, order.id);
  invalidation.items(queryClient);
  queryClient.invalidateQueries({ queryKey: queryKeys.stockQuants.all });
}

/** Start a draft: its ingredients leave the records now, the run stays open. */
export function useStartProduction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      orderId,
      data,
    }: {
      orderId: string;
      data?: ProductionOrderStart;
    }) => productionApi.start(orderId, data),
    onError: rereadRefused(queryClient),
    onSuccess: (order: ProductionOrder) =>
      refreshAfterStockWrite(queryClient, order),
  });
}

/** One portion of an in-progress run's output, onto the shelf. */
export function useAddPortion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      orderId,
      data,
    }: {
      orderId: string;
      data: ProductionPortionCreate;
    }) => productionApi.addPortion(orderId, data),
    onError: rereadRefused(queryClient),
    onSuccess: (order: ProductionOrder) =>
      refreshAfterStockWrite(queryClient, order),
  });
}

/** Close an in-progress run at the quantity the whole of it made. */
export function useFinishProduction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      orderId,
      data,
    }: {
      orderId: string;
      data?: ProductionOrderFinish;
    }) => productionApi.finish(orderId, data),
    onError: rereadRefused(queryClient),
    onSuccess: (order: ProductionOrder) =>
      refreshAfterStockWrite(queryClient, order),
  });
}

/** Tick a process step of an in-progress run with the day it was done. */
export function useTickStep() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      orderId,
      index,
      step,
    }: {
      orderId: string;
      index: number;
      step: ProductionStepTick;
    }) => productionApi.tickStep(orderId, index, step),
    onError: rereadRefused(queryClient),
    onSuccess: (order: ProductionOrder) => {
      invalidation.maker(queryClient, order.id);
    },
  });
}

export function useCancelProduction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, reason }: { orderId: string; reason?: string }) =>
      productionApi.cancel(orderId, reason ? { reason } : undefined),
    onError: rereadRefused(queryClient),
    onSuccess: (order: ProductionOrder) => {
      // Only a run that was in progress holds a material cost and gives its
      // ingredients back; a cancelled draft moved no stock.
      if (order.material_cost != null) {
        refreshAfterStockWrite(queryClient, order);
      } else {
        invalidation.maker(queryClient, order.id);
      }
    },
  });
}

/** Take a completed run back: the ingredients return, the output leaves. */
export function useReverseProduction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) => productionApi.reverse(orderId),
    onSuccess: (order: ProductionOrder) => {
      invalidation.maker(queryClient, order.id);
      // It writes stock as completing does.
      invalidation.items(queryClient);
      queryClient.invalidateQueries({ queryKey: queryKeys.stockQuants.all });
    },
  });
}

/** Monthly financial result aggregation. */
export function useMakerMonthlyResult(months = 6) {
  return useQuery({
    queryKey: queryKeys.maker.monthlyResult(months),
    queryFn: () => productionApi.monthlyResult(months),
    placeholderData: (prev) => prev,
  });
}
