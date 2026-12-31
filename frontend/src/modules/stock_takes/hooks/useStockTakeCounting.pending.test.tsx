import React from "react";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { useStockTakeCounting } from "./useStockTakeCounting";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>{children}</BrowserRouter>
    </QueryClientProvider>
  );
  return { wrapper };
};

const row = (overrides: Record<string, unknown> = {}) => ({
  id: "sti-1",
  item_id: "item-1",
  item_name: "Milk",
  system_quantity: 2,
  counted_quantity: null as number | null,
  location_id: "shelf-2",
  shelf_location: "shelf-2",
  ...overrides,
});

let items: ReturnType<typeof row>[] = [];

const serve = () => {
  server.use(
    http.get("/api/v1/stock-takes/:id", () =>
      HttpResponse.json({
        id: "st-1",
        name: "Monthly Check",
        status: "in_progress",
        location_id: "1",
        location_name: "Kitchen",
        items_count: items.length,
        items,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
    ),
    http.get("/api/v1/locations/1/items", () => HttpResponse.json(onePage([]))),
  );
};

const renderLoaded = async () => {
  const rendered = renderHook(() => useStockTakeCounting("st-1"), {
    wrapper: createWrapper().wrapper,
  });
  await waitFor(() =>
    expect(rendered.result.current.record.stockTake?.location_id).toBeTruthy(),
  );
  return rendered;
};

const shelf = (id: string) => ({ id, path: `Rack A / ${id}` });

beforeEach(() => {
  vi.clearAllMocks();
  items = [row()];
  serve();
});

describe("useStockTakeCounting — closing a shelf with an unreadable box", () => {
  it("says why the shelf cannot close instead of doing nothing", async () => {
    items = [row({ counted_quantity: 2, location_id: "shelf-2" })];
    const { result } = await renderLoaded();
    const onShelf = shelf("shelf-2");

    act(() => {
      result.current.actions.handleQuantityChange("item-1", "");
      result.current.shelfCounting.setShelf(onShelf);
    });
    await act(async () => {
      await result.current.shelfCounting.closeShelf();
    });

    expect(toast.error).toHaveBeenCalledWith(
      "One line at this location has changes that are not saved. Save it before closing the location.",
    );
    expect(result.current.ending.confirmDialogProps.open).toBe(false);
  });
});

describe("useStockTakeCounting — a failed shelf find", () => {
  it("does not leave an invisible error blocking the finish when the goods have no row", async () => {
    server.use(
      http.post("/api/v1/stock-takes/:id/items", () =>
        HttpResponse.json({ detail: "Server broke" }, { status: 500 }),
      ),
    );
    const { result } = await renderLoaded();
    const onShelf = shelf("shelf-2");

    act(() => {
      result.current.shelfCounting.setShelf(onShelf);
      result.current.shelfCounting.countFoundOnShelf("outside-item", onShelf);
    });

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(result.current.drafts.saveErrors).toEqual({});
  });

  it("does not mark a row hidden by the shelf filter", async () => {
    items = [row({ id: "sti-1", item_id: "item-1", location_id: "shelf-1" })];
    server.use(
      http.post("/api/v1/stock-takes/:id/items", () =>
        HttpResponse.json(
          {
            detail: {
              code: "STOCK_TAKE_ITEM_ALREADY_EXISTS",
              message: "Already on the count",
              stock_take_item_id: "sti-1",
              item_id: "item-1",
            },
          },
          { status: 409 },
        ),
      ),
      http.patch(
        "/api/v1/stock-takes/:id/items/:lineId/count",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    const { result } = await renderLoaded();
    const onShelf = shelf("shelf-2");

    act(() => {
      result.current.shelfCounting.setShelf(onShelf);
      result.current.shelfCounting.countFoundOnShelf("item-1", onShelf);
    });

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(result.current.drafts.saveErrors).toEqual({});
  });

  it("marks the row on this shelf under the record the server named", async () => {
    items = [row({ id: "sti-1", item_id: "item-1", location_id: "shelf-2" })];
    server.use(
      http.post("/api/v1/stock-takes/:id/items", () =>
        HttpResponse.json(
          {
            detail: {
              code: "STOCK_TAKE_ITEM_ALREADY_EXISTS",
              message: "Already on the count",
              stock_take_item_id: "sti-1",
              item_id: "item-1",
            },
          },
          { status: 409 },
        ),
      ),
      http.patch(
        "/api/v1/stock-takes/:id/items/:lineId/count",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    const { result } = await renderLoaded();
    const onShelf = shelf("shelf-2");

    act(() => {
      result.current.shelfCounting.setShelf(onShelf);
      result.current.shelfCounting.countFoundOnShelf("scanned-id", onShelf);
    });

    await waitFor(() =>
      expect(result.current.drafts.saveErrors["item-1"]).toBeTruthy(),
    );
    expect(result.current.drafts.saveErrors["scanned-id"]).toBeUndefined();
  });
});

describe("useStockTakeCounting — a shelf closed as 0", () => {
  it("follows another counter's later recount and never writes the 0 back", async () => {
    items = [row({ counted_quantity: null, location_id: "shelf-2" })];
    const patches: Record<string, unknown>[] = [];
    let completes = 0;
    server.use(
      http.post("/api/v1/stock-takes/:id/locations/:locationId/close", () => {
        items = items.map((line) => ({ ...line, counted_quantity: 0 }));
        return HttpResponse.json({
          location_id: "shelf-2",
          path: "Rack A / shelf-2",
          empty: true,
          closed_by_name: "Ann Counter",
          closed_at: new Date().toISOString(),
          counted_as_zero: 1,
        });
      }),
      http.patch(
        "/api/v1/stock-takes/:id/items/:lineId/count",
        async ({ params, request }) => {
          const body = (await request.json()) as Record<string, unknown>;
          patches.push(body);
          return HttpResponse.json({
            id: String(params.lineId),
            counted_quantity: String(body.counted_quantity),
          });
        },
      ),
      http.post("/api/v1/stock-takes/:id/complete", () => {
        completes += 1;
        return HttpResponse.json({ stock_take_id: "st-1" });
      }),
    );

    const { result } = await renderLoaded();
    act(() => {
      result.current.shelfCounting.setShelf(shelf("shelf-2"));
    });
    let closing: Promise<void> = Promise.resolve();
    act(() => {
      closing = result.current.shelfCounting.closeShelf();
    });
    await waitFor(() =>
      expect(result.current.ending.confirmDialogProps.open).toBe(true),
    );
    act(() => {
      result.current.ending.confirmDialogProps.onConfirm();
    });
    await act(async () => {
      await closing;
    });
    await waitFor(() =>
      expect(result.current.drafts.countedQuantities["item-1"]).toBe("0"),
    );

    // Another counter recounts the row the close wrote as 0.
    items = [row({ counted_quantity: 2, location_id: "shelf-2", id: "sti-1" })];
    await act(async () => {
      await result.current.record.refetch();
    });
    await waitFor(() =>
      expect(result.current.drafts.countedQuantities["item-1"]).toBe("2"),
    );
    expect(result.current.drafts.isUnsaved("item-1")).toBe(false);
    expect(result.current.totals.unsavedCount).toBe(0);

    let finishing: Promise<void> = Promise.resolve();
    act(() => {
      finishing = result.current.ending.handleComplete();
    });
    await waitFor(() =>
      expect(result.current.ending.confirmDialogProps.open).toBe(true),
    );
    act(() => {
      result.current.ending.confirmDialogProps.onConfirm();
    });
    await act(async () => {
      await finishing;
    });
    await waitFor(() => expect(completes).toBe(1));
    expect(patches).toHaveLength(0);
    expect(result.current.drafts.countedQuantities["item-1"]).toBe("2");
  });
});
