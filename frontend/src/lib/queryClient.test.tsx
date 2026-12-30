import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { server } from "@/test/mocks/server";
import { queryClient } from "@/lib/queryClient";
import {
  useArchivedItems,
  useItem,
  useItemAggregates,
  useItems,
} from "@/modules/inventory/hooks/useItems";
import { useStockLots } from "@/modules/inventory/hooks/useStockLots";
import { useStockMoves } from "@/modules/inventory/hooks/useStockMoves";
import { useStockQuants } from "@/modules/inventory/hooks/useStockQuants";
import { useStorageItems } from "@/modules/shared/hooks/useStorages";
import { useAwaitingApprovalDocuments } from "@/modules/warehouse/hooks/useAwaitingApprovalDocuments";
import {
  useDocumentRegister,
  useDocumentRegisterRows,
  useDocuments,
} from "@/modules/warehouse/hooks/useDocuments";
import { useDocumentsTodo } from "@/modules/warehouse/hooks/useDocumentsTodo";

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({ isModuleEnabled: () => true, isLoading: false }),
}));

const period = { date_from: "2020-01-01", date_to: "2020-01-31" };

/** A screen left open: reads once, then the reader goes and comes back. */
async function readsAfterReturn(
  useRead: () => { isSuccess: boolean },
  event: "focus" | "visibilitychange",
) {
  let reads = 0;
  server.use(
    http.get("*", () => {
      reads += 1;
      // An empty page, which every list here accepts.
      return HttpResponse.json({ items: [], has_more: false });
    }),
  );
  const { result, unmount } = renderHook(useRead, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(reads).toBe(1);

  act(() => {
    window.dispatchEvent(new Event(event));
  });
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  unmount();
  return reads;
}

const lists: [string, () => { isSuccess: boolean }][] = [
  ["the product list", () => useItems()],
  ["the product totals", () => useItemAggregates()],
  ["the archive", () => useArchivedItems()],
  ["a place's products", () => useStorageItems("place-1")],
  ["stock levels", () => useStockQuants()],
  ["batches", () => useStockLots()],
  ["stock moves", () => useStockMoves()],
  ["documents", () => useDocuments()],
  ["the register", () => useDocumentRegister(period)],
  [
    "the register's rows",
    () => useDocumentRegisterRows({ ...period, group_key: "" }),
  ],
  ["To do", () => useDocumentsTodo()],
  ["the approval queue", () => useAwaitingApprovalDocuments()],
];

// The test setup makes every answer stale at once; the application keeps one
// fresh for five minutes, which is what a return has to get past.
beforeAll(() => {
  queryClient.setDefaultOptions({
    queries: { staleTime: 300_000, refetchOnWindowFocus: false, retry: false },
  });
});

afterEach(() => {
  queryClient.clear();
});

describe("coming back to a list left open", () => {
  it.each(lists)("reads %s again", async (_name, useRead) => {
    expect(await readsAfterReturn(useRead, "visibilitychange")).toBe(2);
  });

  // A window beside another is never hidden, so no visibility change fires.
  it("notices a window clicked back into", async () => {
    expect(await readsAfterReturn(() => useItems(), "focus")).toBe(2);
  });

  // A form is seeded from the record it edits.
  it("leaves one record alone", async () => {
    expect(await readsAfterReturn(() => useItem("item-1"), "focus")).toBe(1);
  });
});
