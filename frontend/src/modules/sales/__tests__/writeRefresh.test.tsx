import { renderHook, act, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  type QueryKey,
} from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "@/test/mocks/server";
import { queryKeys } from "@/hooks/queries/keys";

import {
  useHandoverOrder,
  useOrderFromSupplier,
  useReturnGoods,
  useSettle,
} from "../hooks/useSales";
import { queryKeys as salesQueryKeys } from "../queryKeys";

/** Each write as its screen sends it. */
function useSalesWrites() {
  const handover = useHandoverOrder();
  const supplierOrder = useOrderFromSupplier();
  const goodsReturn = useReturnGoods();
  const settlement = useSettle();
  return {
    handover: () => handover.mutateAsync({ id: "order-1" }),
    supplierOrder: () =>
      supplierOrder.mutateAsync({
        id: "order-1",
        lineId: "line-1",
        version: 1,
      }),
    goodsReturn: () =>
      goodsReturn.mutateAsync({
        id: "order-1",
        data: { reason_code: "OTHER", lines: [] },
      }),
    settlement: () =>
      settlement.mutateAsync({
        data: { partner_id: "partner-1", location_id: "shelf-1", lines: [] },
        press: "press-1",
      }),
  };
}

const writes: [string, keyof ReturnType<typeof useSalesWrites>, QueryKey[]][] =
  [
    ["a hand-over", "handover", [queryKeys.documents.all, queryKeys.items.all]],
    [
      "an order from the supplier",
      "supplierOrder",
      [queryKeys.purchaseOrders.all, queryKeys.documents.all],
    ],
    ["a customer's return", "goodsReturn", [queryKeys.documents.all]],
    [
      "a partner's settlement",
      "settlement",
      [queryKeys.documents.all, queryKeys.stockQuants.all],
    ],
  ];

describe("a sales write", () => {
  it.each(writes)(
    "%s marks stale what it changes, not everything",
    async (_name, write, changed) => {
      server.use(http.post("*", () => HttpResponse.json({})));
      const client = new QueryClient();
      // The test setup drops an entry nobody watches at once.
      client.setDefaultOptions({ queries: { gcTime: Infinity } });
      const own = salesQueryKeys.sales.order("order-1");
      for (const key of [...changed, own, queryKeys.categories.all]) {
        client.setQueryData(key, {});
      }
      const { result } = renderHook(useSalesWrites, {
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      });

      await act(async () => {
        await result.current[write]();
      });

      await waitFor(() =>
        expect(client.getQueryState(own)?.isInvalidated).toBe(true),
      );
      for (const key of changed) {
        expect(client.getQueryState(key)?.isInvalidated).toBe(true);
      }
      expect(
        client.getQueryState(queryKeys.categories.all)?.isInvalidated,
      ).toBe(false);
    },
  );
});
