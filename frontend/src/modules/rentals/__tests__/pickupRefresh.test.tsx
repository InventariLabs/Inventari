import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "@/test/mocks/server";
import { queryKeys } from "@/hooks/queries/keys";

import { usePickupBooking } from "../hooks/useRentals";

describe("a pickup", () => {
  it("leaves the equipment screens to be read again", async () => {
    server.use(http.post("*", () => HttpResponse.json({})));
    const client = new QueryClient();
    // The test setup drops an entry nobody watches at once.
    client.setDefaultOptions({ queries: { gcTime: Infinity } });
    client.setQueryData(queryKeys.equipment.dashboard, {});
    client.setQueryData(queryKeys.categories.all, []);
    const { result } = renderHook(() => usePickupBooking(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    act(() =>
      result.current.mutate({
        id: "booking-1",
        data: { item_ids: [] },
      }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(
      client.getQueryState(queryKeys.equipment.dashboard)?.isInvalidated,
    ).toBe(true);
    expect(client.getQueryState(queryKeys.categories.all)?.isInvalidated).toBe(
      false,
    );
  });
});
