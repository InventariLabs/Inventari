import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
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
