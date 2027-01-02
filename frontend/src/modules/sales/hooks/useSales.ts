import { useCallback } from "react";
import { keepPreviousData, type QueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import {
  downloadBlob,
  prepareImageUpload,
  invalidateAfterWrite,
  useAppMutation,
  useModuleQuery,
} from "@/module-sdk";
import { useAiPurposes } from "@/modules/settings/hooks/useAiConnections";

import {
  salesApi,
  type HeldParams,
  type InvoiceOutcome,
  type LineInput,
  type LineUpdate,
  type OrderListParams,
  type OrderUpdate,
  type PaymentCreate,
  type PriceList,
  type PriceListIn,
  type PriceRowIn,
  type PromiseRequest,
  type ReportPeriod,
  type SalesReturnRequest,
  type SalesSettings,
  type StandingOrderIn,
  type SettlementCreate,
  type TermsIn,
} from "../api/sales";
import { queryKeys } from "../queryKeys";

const MODULE = "sales";

function invalidateSales(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: queryKeys.sales.all });
}

export function useStart() {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.sales.start(),
    queryFn: salesApi.start,
    // Switching a customer off or on, on the partner's page, changes the answer.
    staleTime: 0,
  });
}

export function useOrders(params: OrderListParams) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.sales.orders(params as Record<string, unknown>),
    queryFn: () => salesApi.orders(params),
  });
}

export function useOrder(id: string | undefined) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.sales.order(id ?? ""),
    queryFn: () => salesApi.order(id as string),
    extraEnabled: Boolean(id),
  });
}

export function useCreateOrder() {
  return useAppMutation(salesApi.createOrder, invalidateSales);
}

export function useUpdateOrder() {
  return useAppMutation(
    ({ id, data }: { id: string; data: OrderUpdate }) =>
      salesApi.updateOrder(id, data),
    invalidateSales,
  );
}

export function useConfirmOrder() {
  return useAppMutation(
    ({
      id,
      version,
      validUntil,
    }: {
      id: string;
      version?: number;
      validUntil?: string;
    }) => salesApi.confirm(id, { version, valid_until: validUntil }),
    invalidateSales,
  );
}

export function useReserveOrder() {
  return useAppMutation(
    ({ id, version }: { id: string; version?: number }) =>
      salesApi.reserve(id, version),
    invalidateSales,
  );
}

export function useHandoverOrder() {
  return useAppMutation(
    ({ id, version }: { id: string; version?: number }) =>
      salesApi.handover(id, version),
    // The goods left stock and completed their WZ.
    (qc) => {
      invalidateSales(qc);
      invalidateAfterWrite(qc, "documents");
    },
  );
}

export function useEndOrder() {
  return useAppMutation(
    ({
      id,
      action,
      version,
      reason,
    }: {
      id: string;
      action: "cancel" | "close" | "refuse";
      version?: number;
      reason?: string;
    }) => salesApi[action](id, { version, reason }),
    invalidateSales,
  );
}

export function useAddLine() {
  return useAppMutation(
    ({
      id,
      line,
      version,
    }: {
      id: string;
      line: LineInput;
      version?: number;
    }) => salesApi.addLine(id, line, version),
    invalidateSales,
  );
}

export function useUpdateLine() {
  return useAppMutation(
    ({ id, lineId, data }: { id: string; lineId: string; data: LineUpdate }) =>
      salesApi.updateLine(id, lineId, data),
    invalidateSales,
  );
}

export function useRemoveLine() {
  return useAppMutation(
    ({
      id,
      lineId,
      version,
    }: {
      id: string;
      lineId: string;
      version?: number;
    }) => salesApi.removeLine(id, lineId, version),
    invalidateSales,
  );
}

/** The shelf and what is on its way for one product; asked while `enabled`. */
export function useSupply(
  productId: string,
  dispatchLocationId: string | null | undefined,
  enabled: boolean,
  /** Whose order it is, and for when: a customer may refuse short-dated goods. */
  partnerId?: string,
  wantedOn?: string,
) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.sales.supply(
      productId,
      dispatchLocationId ?? "",
      partnerId,
      wantedOn,
    ),
    queryFn: () =>
      salesApi.supply(productId, dispatchLocationId, partnerId, wantedOn),
    extraEnabled: enabled && Boolean(productId),
  });
}

export function useAddPromise() {
  return useAppMutation(
    ({
      id,
      lineId,
      data,
    }: {
      id: string;
      lineId: string;
      data: PromiseRequest;
    }) => salesApi.addPromise(id, lineId, data),
    invalidateSales,
  );
}

/** Saves the order's printed confirmation as a file. */
export function useDownloadConfirmation() {
  return useAppMutation(
    async ({ id, number }: { id: string; number: string }) =>
      downloadBlob(
        await salesApi.pdf(id),
        `${number.replaceAll("/", "-")}.pdf`,
      ),
    // The order is read, not changed: no list goes stale.
    () => {},
  );
}

/**
 * Saves a CSV the server writes; a failure names the file that did not come.
 * Not a mutation: it only reads, so an account that may not write has it too.
 */
export function useDownloadCsv(filename: string) {
  const { t } = useTranslation("sales");
  return useCallback(
    async (read: () => Promise<Blob>) => {
      try {
        downloadBlob(await read(), filename);
      } catch {
        toast.error(t("downloadFailed", { filename }));
      }
    },
    [t, filename],
  );
}

export function useOrderFromSupplier() {
  return useAppMutation(
    ({
      id,
      lineId,
      version,
    }: {
      id: string;
      lineId: string;
      version: number;
    }) => salesApi.orderFromSupplier(id, lineId, version),
    // It drafts a purchase order.
    (qc) => {
      invalidateSales(qc);
      invalidateAfterWrite(qc, "purchaseOrders");
    },
  );
}

export function useReturnGoods() {
  return useAppMutation(
    ({ id, data }: { id: string; data: SalesReturnRequest }) =>
      salesApi.returnGoods(id, data),
    // The return waits in the warehouse's work.
    (qc) => {
      invalidateSales(qc);
      invalidateAfterWrite(qc, "documents");
    },
  );
}

export function useStandingOrders(partnerId: string) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.sales.standing(partnerId),
    queryFn: () => salesApi.standingOrders(partnerId),
    // The reason an order waits depends on whether the customer is active.
    staleTime: 0,
  });
}

export function useSaveStanding(partnerId: string) {
  return useAppMutation(
    ({ id, data }: { id?: string; data: StandingOrderIn }) =>
      id
        ? salesApi.updateStanding(id, data)
        : salesApi.createStanding(partnerId, data),
    invalidateSales,
  );
}

export function useRemoveStanding() {
  return useAppMutation(salesApi.removeStanding, invalidateSales);
}

export function useRemovePromise() {
  return useAppMutation(
    ({
      id,
      promiseId,
      version,
    }: {
      id: string;
      promiseId: string;
      version?: number;
    }) => salesApi.removePromise(id, promiseId, version),
    invalidateSales,
  );
}

export function useAddPayment() {
  return useAppMutation(
    ({ id, data }: { id: string; data: PaymentCreate }) =>
      salesApi.addPayment(id, data),
    invalidateSales,
  );
}

export function useMarkPaid() {
  return useAppMutation(
    ({ id, version }: { id: string; version?: number }) =>
      salesApi.markPaid(id, version),
    invalidateSales,
  );
}

export function useSendOrder() {
  return useAppMutation(salesApi.send, invalidateSales);
}

export function useReportOutcome() {
  const { t } = useTranslation("sales");
  return useAppMutation(
    ({ recordId, body }: { recordId: string; body: InvoiceOutcome }) =>
      salesApi.reportOutcome(recordId, body),
    invalidateSales,
    { errorFallback: t("invoice.numberFailed") },
  );
}

export function useReopenRecord() {
  return useAppMutation(salesApi.reopenRecord, invalidateSales);
}

export function useRate(currency: string) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.sales.rate(currency),
    queryFn: () => salesApi.rate(currency),
    extraEnabled: currency.length === 3,
  });
}

export function usePrices(params: {
  scope: "base" | "list" | "customer";
  scope_id?: string;
  q?: string;
  limit?: number;
  offset?: number;
}) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.sales.prices(params),
    queryFn: () => salesApi.prices(params),
    extraEnabled: params.scope === "base" || Boolean(params.scope_id),
  });
}

export function useSetBasePrice() {
  return useAppMutation(
    ({
      productId,
      price,
      version,
    }: {
      productId: string;
      price: string;
      version?: number;
    }) => salesApi.setBasePrice(productId, price, version),
    invalidateSales,
  );
}

export function useSetCustomerPrice() {
  return useAppMutation(
    ({
      partnerId,
      productId,
      price,
      version,
    }: {
      partnerId: string;
      productId: string;
      price: string;
      version?: number;
    }) => salesApi.setCustomerPrice(partnerId, productId, price, version),
    invalidateSales,
  );
}

export function useRemoveBasePrice() {
  return useAppMutation(
    ({ productId, version }: { productId: string; version?: number }) =>
      salesApi.removeBasePrice(productId, version),
    invalidateSales,
  );
}

export function useRemoveCustomerPrice() {
  return useAppMutation(
    ({
      partnerId,
      productId,
      version,
    }: {
      partnerId: string;
      productId: string;
      version?: number;
    }) => salesApi.removeCustomerPrice(partnerId, productId, version),
    invalidateSales,
  );
}

export function usePriceLists() {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.sales.priceLists(),
    queryFn: salesApi.priceLists,
  });
}

export function useCreatePriceList() {
  return useAppMutation(salesApi.createPriceList, (qc, created) => {
    // Show the new list from the answer in hand and only mark the read stale: a refetch
    // that lags the write would take the list off the screen.
    qc.setQueryData<{ items: PriceList[] }>(
      queryKeys.sales.priceLists(),
      (old) =>
        old && !old.items.some((item) => item.id === created.id)
          ? {
              ...old,
              items: [...old.items, created].sort((a, b) =>
                a.name.localeCompare(b.name),
              ),
            }
          : old,
    );
    void qc.invalidateQueries({
      queryKey: queryKeys.sales.priceLists(),
      refetchType: "none",
    });
  });
}

export function useUpdatePriceList() {
  return useAppMutation(
    ({ id, data }: { id: string; data: PriceListIn }) =>
      salesApi.updatePriceList(id, data),
    invalidateSales,
  );
}

export function useDeletePriceList() {
  return useAppMutation(salesApi.deletePriceList, invalidateSales);
}

export function useAddPriceRow() {
  return useAppMutation(
    ({ id, data }: { id: string; data: PriceRowIn }) =>
      salesApi.addPriceRow(id, data),
    invalidateSales,
  );
}

export function useRemovePriceRow() {
  return useAppMutation(
    ({ id, rowId }: { id: string; rowId: string }) =>
      salesApi.removePriceRow(id, rowId),
    invalidateSales,
  );
}

export function useTerms(partnerId: string | undefined) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.sales.terms(partnerId ?? ""),
    queryFn: () => salesApi.terms(partnerId as string),
    extraEnabled: Boolean(partnerId),
  });
}

export function useSaveTerms() {
  return useAppMutation(
    ({ partnerId, data }: { partnerId: string; data: TermsIn }) =>
      salesApi.saveTerms(partnerId, data),
    invalidateSales,
  );
}

export function usePartnerSales(partnerId: string | undefined) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.sales.partnerSales(partnerId ?? ""),
    queryFn: () => salesApi.partnerSales(partnerId as string),
    extraEnabled: Boolean(partnerId),
  });
}

export function useReport(period: ReportPeriod) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.sales.report({ ...period }),
    queryFn: () => salesApi.report(period),
  });
}

export function useHeld(partnerId: string, params: HeldParams) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.sales.held(partnerId, { ...params }),
    queryFn: () => salesApi.held(partnerId, params),
    // The table stays while a typed count is being worked out.
    placeholderData: keepPreviousData,
  });
}

export function useSettle() {
  return useAppMutation(
    ({ data, press }: { data: SettlementCreate; press: string }) =>
      salesApi.settle(data, press),
    // The goods left the partner's shelf by a warehouse document.
    (qc) => {
      invalidateSales(qc);
      invalidateAfterWrite(qc, "documents");
    },
  );
}

export function useProductSearch(
  q: string,
  partnerId?: string,
  currency?: string,
) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.sales.products(partnerId ?? "", q, currency ?? ""),
    queryFn: () => salesApi.products(q, partnerId, currency),
    extraEnabled: q.trim().length > 0,
  });
}

export function useSalesSettings() {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.sales.settings(),
    queryFn: salesApi.settings,
  });
}

export function useSaveSettings() {
  return useAppMutation(
    salesApi.saveSettings,
    (qc, _saved, dispatchLocationId) => {
      // Otherwise the picker would show the previous place while the settings are
      // refetched.
      qc.setQueryData<SalesSettings>(
        queryKeys.sales.settings(),
        (old) => old && { ...old, dispatch_location_id: dispatchLocationId },
      );
      invalidateSales(qc);
    },
  );
}

/** Which kinds of input have an AI connection that can draft an order from them. */
export function useDraftInputs() {
  const { data } = useAiPurposes();
  const usable = (key: string) =>
    Boolean(data?.some((purpose) => purpose.key === key && purpose.usable));
  return {
    text: usable("sales.order_parse"),
    photo: usable("sales.order_photo"),
  };
}

/** A pasted message or a photographed list, read into a draft. Nothing is saved. */
export function useDraftOrder() {
  const { t } = useTranslation("sales");
  return useAppMutation(
    async (input: { text: string } | { photo: File }) =>
      "text" in input
        ? salesApi.draftFromText(input.text)
        : salesApi.draftFromPhoto(await prepareImageUpload(input.photo)),
    () => undefined,
    { errorFallback: t("message.failed") },
  );
}

export function useAnalyzeImport() {
  return useAppMutation(salesApi.analyzeImport, () => undefined);
}

export function useImportOrders() {
  return useAppMutation(
    ({ file, mapping }: { file: File; mapping: Record<string, string> }) =>
      salesApi.importOrders(file, mapping),
    invalidateSales,
  );
}
