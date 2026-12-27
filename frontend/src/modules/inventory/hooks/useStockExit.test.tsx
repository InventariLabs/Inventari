import { describe, it, expect, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import * as React from "react";

import { server } from "@/test/mocks/server";
import { useStockExit } from "./useStockExit";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe("useStockExit", () => {
  it("confirms the amount that was removed, with its unit", async () => {
    server.use(
      http.patch("/api/v1/items/:id/consume", () =>
        HttpResponse.json({
          id: "item-1",
          quantity: 20,
          uom: { symbol: "pcs" },
        }),
      ),
    );
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    const { result } = renderHook(() => useStockExit(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>
          <MemoryRouter>{children}</MemoryRouter>
        </QueryClientProvider>
      ),
    });

    await act(() => result.current.mutateAsync("item-1", 5));

    const [message] = vi.mocked(toast.success).mock.calls.at(-1) as [string];
    expect(message).toBe("Removed 5 pcs. — 20 pcs. left");
  });
});

/** The toast types its action as a button or any node; undo is a button. */
function isPressable(value: unknown): value is { onClick: () => void } {
  return typeof value === "object" && value !== null && "onClick" in value;
}

describe("useStockExit with a unit other than the record's", () => {
  it("says what left as it was asked and undoes it in the record's unit", async () => {
    const sent: unknown[] = [];
    const answer = (quantity: number) =>
      HttpResponse.json({
        id: "item-1",
        quantity,
        uom: { symbol: "kg", rounding: "0.001000" },
      });
    server.use(
      http.patch("/api/v1/items/:id/consume", async ({ request }) => {
        sent.push(await request.json());
        return answer(9.77);
      }),
      http.patch("/api/v1/items/:id/add", async ({ request }) => {
        sent.push(await request.json());
        return answer(10.07);
      }),
    );
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    const { result } = renderHook(() => useStockExit(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>
          <MemoryRouter>{children}</MemoryRouter>
        </QueryClientProvider>
      ),
    });

    await act(() =>
      result.current.mutateAsync("item-1", 0.3, "USED", undefined, {
        quantity: 300,
        uomId: "uom-g",
        symbol: "g",
        rounding: "0.001000",
      }),
    );

    const [message, options] = vi.mocked(toast.success).mock.calls.at(-1)!;
    expect(message).toBe("Removed 300 g — 9.77 kg left");
    const undo = options?.action;
    if (!isPressable(undo)) throw new Error("no undo was offered");
    await act(async () => undo.onClick());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent).toEqual([
      { quantity: 300, reason: "USED", uom_id: "uom-g" },
      { quantity: 0.3 },
    ]);
  });
});
