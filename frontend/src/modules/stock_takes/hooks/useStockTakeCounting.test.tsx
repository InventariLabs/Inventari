import React from "react";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useStockTakeCounting } from "./useStockTakeCounting";
import type { Item } from "@/types";
import { queryKeys } from "@/hooks/queries/keys";
import { useFormGuardStore } from "@/store/formGuardStore";
import { server } from "@/test/mocks/server";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { onePage } from "@/test/mocks/page";
import { settle, until } from "@/test/time";
import { deafToTheFirst } from "@/test/deafServer";
import { REQUEST_TIMEOUT_MS } from "@/lib/api/timeouts";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const mockStockTake = {
  id: "st-1",
  name: "Monthly Check",
  status: "in_progress",
  location_id: "1",
  location_name: "Kitchen",
  items_count: 2,
  items: [
    {
      id: "sti-1",
      item_id: "item-1",
      name: "Test Item",
      system_quantity: 5,
      counted_quantity: 3,
      notes: "some note",
    },
  ],
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>{children}</BrowserRouter>
    </QueryClientProvider>
  );
  return { wrapper, queryClient };
};

/**
 * Render the hook and wait for the count it works on to arrive.
 *
 * The cases wait for the count to load instead of sleeping for a fixed time and
 * trusting it has loaded by then. A test that fires too early finds no
 * location, so `handleAddNewItem` returns without sending a POST.
 */
const renderLoaded = async () => {
  const rendered = renderHook(() => useStockTakeCounting("st-1"), {
    wrapper: createWrapper().wrapper,
  });
  await waitFor(() =>
    expect(rendered.result.current.record.stockTake?.location_id).toBeTruthy(),
  );
  // The drafts are seeded a tick after the rows arrive: a test that types or
  // saves before then writes into drafts the seed is about to replace.
  await waitFor(() => {
    const {
      record: { stockTake },
      drafts: { countedQuantities },
    } = rendered.result.current;
    for (const line of stockTake?.items ?? []) {
      if (line.item_id) expect(countedQuantities).toHaveProperty(line.item_id);
    }
  });
  return rendered;
};

describe("useStockTakeCounting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    server.use(
      http.get("/api/v1/stock-takes/:id", () =>
        HttpResponse.json(mockStockTake),
      ),
    );
  });

  it("is disabled when id is undefined", () => {
    const { result } = renderHook(() => useStockTakeCounting(undefined), {
      wrapper: createWrapper().wrapper,
    });
    expect(result.current.record.isLoading).toBe(false);
    expect(result.current.record.stockTake).toBeUndefined();
  });

  it("returns initial state with defaults", () => {
    const { result } = renderHook(() => useStockTakeCounting("st-1"), {
      wrapper: createWrapper().wrapper,
    });
    expect(result.current.search.searchQuery).toBe("");
    expect(result.current.filters.showDiscrepancies).toBe(false);
    expect(result.current.adding.isAddingNewItem).toBe(false);
  });

  it("updates searchQuery via setSearchQuery", () => {
    const { result } = renderHook(() => useStockTakeCounting("st-1"), {
      wrapper: createWrapper().wrapper,
    });
    act(() => {
      result.current.search.setSearchQuery("milk");
    });
    expect(result.current.search.searchQuery).toBe("milk");
  });

  it("toggles showDiscrepancies via setShowDiscrepancies", () => {
    const { result } = renderHook(() => useStockTakeCounting("st-1"), {
      wrapper: createWrapper().wrapper,
    });
    act(() => {
      result.current.filters.setShowDiscrepancies(true);
    });
    expect(result.current.filters.showDiscrepancies).toBe(true);
  });

  it("keeps a counted quantity exactly as it was typed", () => {
    const { result } = renderHook(() => useStockTakeCounting("st-1"), {
      wrapper: createWrapper().wrapper,
    });
    act(() => {
      result.current.actions.handleQuantityChange("item-1", "10.5");
    });
    expect(result.current.drafts.countedQuantities["item-1"]).toBe("10.5");
  });

  it("stops the step button at nothing rather than below it", () => {
    const { result } = renderHook(() => useStockTakeCounting("st-1"), {
      wrapper: createWrapper().wrapper,
    });
    act(() => {
      result.current.actions.handleQuantityChange("item-1", "1");
    });
    act(() => {
      result.current.actions.handleQuantityStep("item-1", -1);
    });
    act(() => {
      result.current.actions.handleQuantityStep("item-1", -1);
    });
    expect(result.current.drafts.countedQuantities["item-1"]).toBe("0");
  });

  // 4.35 minus one step is 3.3499999999999996 in binary floating point, and
  // the box is what somebody reads back off the shelf before typing the next
  // row. The difference on the card was already rounded to the unit's scale;
  // the box the number is typed into was not.
  it("steps a decimal count without leaving a floating-point tail", () => {
    const { result } = renderHook(() => useStockTakeCounting("st-1"), {
      wrapper: createWrapper().wrapper,
    });
    act(() => {
      result.current.actions.handleQuantityChange("item-1", "4.35");
    });
    act(() => {
      result.current.actions.handleQuantityStep("item-1", -1);
    });
    expect(result.current.drafts.countedQuantities["item-1"]).toBe("3.35");
  });

  // A refused save keeps the number in the box and marks the row with the
  // reason, so the reader can retry without retyping.
  it("keeps a refused count in its box and records the row's error", async () => {
    server.use(
      http.get("/api/v1/stock-takes/:id", () =>
        HttpResponse.json({
          ...mockStockTake,
          items: [{ ...mockStockTake.items[0], counted_quantity: "2.150" }],
        }),
      ),
      http.patch("/api/v1/stock-takes/:id/items/:itemId/count", () =>
        HttpResponse.json({ detail: "refused" }, { status: 409 }),
      ),
    );

    const { result } = await renderLoaded();

    act(() => {
      result.current.actions.handleQuantityChange("item-1", "7");
    });
    act(() => {
      result.current.actions.handleSaveItem("item-1");
    });

    await waitFor(() =>
      expect(result.current.drafts.saveErrors["item-1"]).toBe("refused"),
    );
    expect(result.current.drafts.countedQuantities["item-1"]).toBe("7");
  });

  it("names the row whose count could not be saved, not only its product", async () => {
    const row = { ...mockStockTake.items[0], item_name: "Honey" };
    server.use(
      http.get("/api/v1/stock-takes/:id", () =>
        HttpResponse.json({
          ...mockStockTake,
          items: [
            { ...row, shelf_location: "A-1-01", lot_name: "LOT-A" },
            {
              ...row,
              id: "sti-2",
              item_id: "item-2",
              shelf_location: "B-2-02",
              lot_name: "LOT-B",
            },
          ],
        }),
      ),
      http.patch("/api/v1/stock-takes/:id/items/:itemId/count", () =>
        HttpResponse.json({}, { status: 500 }),
      ),
    );

    const { result } = await renderLoaded();
    act(() => {
      result.current.actions.handleQuantityChange("item-2", "7");
    });
    act(() => {
      result.current.actions.handleSaveItem("item-2");
    });

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Failed to save the count of Honey (B-2-02 • Batch LOT-B)",
      ),
    );
  });

  // Nothing is not zero: a Save on an empty (or unreadable) box must not turn
  // "not counted" into "counted none".
  it.each(["", "1.34.13"])(
    "sends nothing when the box holds %j",
    async (text) => {
      const saved = vi.fn();
      server.use(
        http.patch("/api/v1/stock-takes/:id/items/:itemId/count", () => {
          saved();
          return HttpResponse.json({});
        }),
      );
      const { result } = await renderLoaded();

      act(() => {
        result.current.actions.handleQuantityChange("item-1", text);
      });
      act(() => {
        result.current.actions.handleSaveItem("item-1");
      });
      await settle();

      expect(saved).not.toHaveBeenCalled();
    },
  );

  it("handles API error gracefully", async () => {
    server.use(
      http.get("/api/v1/stock-takes/:id", () =>
        HttpResponse.json({ detail: "Not found" }, { status: 404 }),
      ),
    );
    const { result } = renderHook(() => useStockTakeCounting("bad-id"), {
      wrapper: createWrapper().wrapper,
    });
    // Hook should not throw — isLoading cycles and then isError is set
    expect(result.current).toBeDefined();
  });

  it("preserves user-edited quantity when stockTake query refetches", async () => {
    const { wrapper, queryClient } = createWrapper();
    const { result } = renderHook(() => useStockTakeCounting("st-1"), {
      wrapper,
    });
    // Seeding happens in an effect once the query resolves — waiting on a
    // fixed sleep instead of `waitFor` flakes under full-suite load.
    await waitFor(() => {
      expect(result.current.drafts.countedQuantities["item-1"]).toBe("3");
    });

    act(() => {
      result.current.actions.handleQuantityChange("item-1", "99");
    });
    expect(result.current.drafts.countedQuantities["item-1"]).toBe("99");

    // Return payload that differs (fresh updated_at) so React Query
    // structural sharing yields a NEW stockTake reference, exactly like
    // a real refetch after a mutation.
    server.use(
      http.get("/api/v1/stock-takes/:id", () =>
        HttpResponse.json({
          ...mockStockTake,
          updated_at: new Date().toISOString(),
        }),
      ),
    );

    await act(async () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.stockTakes.detail("st-1"),
      });
    });
    // The refetched payload must not overwrite the user's edit.
    await waitFor(() => {
      expect(result.current.drafts.countedQuantities["item-1"]).toBe("99");
    });
  });

  it("counts progress only from listed items; surpluses get a separate counter", async () => {
    const { result } = renderHook(() => useStockTakeCounting("st-1"), {
      wrapper: createWrapper().wrapper,
    });

    // item-1 is listed (seeded counted: 3); item-2 is a surplus.
    await waitFor(() => {
      expect(result.current.drafts.countedQuantities["item-1"]).toBe("3");
    });
    act(() => {
      result.current.actions.handleQuantityChange("item-2", "4");
    });

    expect(result.current.totals.totalCount).toBe(2);
    expect(result.current.totals.countedCount).toBe(1);
    expect(result.current.totals.surplusCount).toBe(1);
  });

  it("derives location levels from stock take items", async () => {
    server.use(
      http.get("/api/v1/stock-takes/:id", () =>
        HttpResponse.json({
          ...mockStockTake,
          items: [
            {
              id: "sti-1",
              item_id: "item-1",
              name: "Test Item",
              system_quantity: 5,
              counted_quantity: 3,
              shelf_location: "A-1-01",
            },
            {
              id: "sti-2",
              item_id: "item-2",
              name: "Second Item",
              system_quantity: 2,
              counted_quantity: null,
              shelf_location: "A-2-02",
            },
          ],
        }),
      ),
    );
    const { result } = await renderLoaded();
    expect(result.current.filters.locationLevels).toEqual(["A"]);
  });

  // products in the location but not in the stock take snapshot
  // are exposed for the outside-items bar.
  it("exposes products outside the stock take snapshot", async () => {
    server.use(
      http.get("/api/v1/locations/1/items", () =>
        HttpResponse.json(
          onePage([
            { id: "item-1", name: "Test Item", quantity: 5 },
            { id: "item-9", name: "New Arrival", quantity: 2 },
          ]),
        ),
      ),
    );
    const { result } = renderHook(() => useStockTakeCounting("st-1"), {
      wrapper: createWrapper().wrapper,
    });
    await waitFor(() => {
      expect(result.current.totals.outsideItems.map((i) => i.id)).toEqual([
        "item-9",
      ]);
    });
  });

  // A parent count claims the whole subtree, so a product received onto a
  // sub-place after the snapshot is offered like one on the counted place.
  it("offers a product added on a sub-location after the snapshot", async () => {
    server.use(
      http.get("/api/v1/locations/1/items", ({ request }) => {
        const inside =
          new URL(request.url).searchParams.get("include_inside") === "true";
        return HttpResponse.json(
          onePage([
            { id: "item-1", name: "Test Item", quantity: 5 },
            ...(inside
              ? [{ id: "item-8", name: "On the Dock", quantity: 1 }]
              : []),
          ]),
        );
      }),
    );
    const { result } = renderHook(() => useStockTakeCounting("st-1"), {
      wrapper: createWrapper().wrapper,
    });
    await waitFor(() => {
      expect(result.current.totals.outsideItems.map((i) => i.id)).toEqual([
        "item-8",
      ]);
    });
  });

  // A record the bar offers joins the count as a row, not as a number: its
  // unit, batch and expected quantity say what is there, the box is empty,
  // and the bar stops listing it as outside.
  it("adds a find from the bar without a prefilled count", async () => {
    let listed = false;
    const posts: Record<string, unknown>[] = [];
    server.use(
      http.get("/api/v1/stock-takes/:id", () =>
        HttpResponse.json({
          ...mockStockTake,
          items: listed
            ? [
                ...mockStockTake.items,
                {
                  id: "sti-9",
                  item_id: "item-9",
                  item_name: "New Arrival",
                  system_quantity: 2,
                  counted_quantity: null,
                  lot_name: "LOT-9",
                  uom_symbol: "kg",
                },
              ]
            : mockStockTake.items,
        }),
      ),
      http.get("/api/v1/locations/1/items", () =>
        HttpResponse.json(
          onePage([
            { id: "item-1", name: "Test Item", quantity: 5 },
            { id: "item-9", name: "New Arrival", quantity: 2 },
          ]),
        ),
      ),
      http.post("/api/v1/stock-takes/:id/items", async ({ request }) => {
        posts.push((await request.json()) as Record<string, unknown>);
        listed = true;
        return HttpResponse.json(
          {
            id: "sti-9",
            item_id: "item-9",
            item_name: "New Arrival",
            system_quantity: 2,
            counted_quantity: null,
            lot_name: "LOT-9",
            uom_symbol: "kg",
          },
          { status: 201 },
        );
      }),
    );
    const { result } = await renderLoaded();
    await waitFor(() =>
      expect(result.current.totals.outsideItems.map((item) => item.id)).toEqual(
        ["item-9"],
      ),
    );

    act(() => {
      result.current.adding.handleAddItem(
        result.current.totals.outsideItems[0],
      );
    });

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ item_id: "item-9" });
    expect(result.current.drafts.countedQuantities["item-9"]).toBe("");
    await waitFor(() =>
      expect(result.current.totals.outsideItems).toHaveLength(0),
    );
  });

  // Picked twice before the first answer: the line the first one made stays,
  // whatever becomes of the second.
  it("keeps the row of a listed find when a second add of it fails", async () => {
    let listed = false;
    let asked = 0;
    let fail = () => {};
    const held = new Promise<void>((resolve) => (fail = resolve));
    const find = { id: "sti-9", item_id: "item-9", counted_quantity: null };
    server.use(
      http.get("/api/v1/stock-takes/:id", () =>
        HttpResponse.json({
          ...mockStockTake,
          items: listed ? [...mockStockTake.items, find] : mockStockTake.items,
        }),
      ),
      http.post("/api/v1/stock-takes/:id/items", async () => {
        asked += 1;
        if (asked === 1) {
          listed = true;
          return HttpResponse.json(find, { status: 201 });
        }
        await held;
        return HttpResponse.json({}, { status: 500 });
      }),
    );
    const { result } = await renderLoaded();

    act(() => {
      const item = { id: "item-9", name: "New Arrival" } as Item;
      result.current.adding.handleAddItem(item);
      result.current.adding.handleAddItem(item);
    });
    await waitFor(() =>
      expect(result.current.drafts.getStockTakeItem("item-9")).toBeDefined(),
    );
    act(() => fail());

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(result.current.drafts.countedQuantities["item-9"]).toBe("");
  });

  // Creating a product on the fly must POST /items in the
  // counted location and then register the surplus — not create a
  // phantom in-memory id.
  //
  // The record is opened holding nothing. Created with the counted quantity,
  // the goods were on the shelf before the count was closed (a cancelled
  // count left them there), the row's baseline read the same number as the
  // count, and the correction document closing the count had no line for
  // them. The count is what puts them on the shelf, once, when it closes.
  it("creates a product in the location and registers it as surplus", async () => {
    const itemPosts: Record<string, unknown>[] = [];
    const surplusPosts: Record<string, unknown>[] = [];
    server.use(
      http.post("/api/v1/items", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        itemPosts.push(body);
        return HttpResponse.json(
          { id: "item-new", name: body.name },
          { status: 201 },
        );
      }),
      http.post("/api/v1/stock-takes/:id/items", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        surplusPosts.push(body);
        return HttpResponse.json({ id: "sti-new" }, { status: 201 });
      }),
    );

    const { result } = await renderLoaded();

    act(() => {
      result.current.adding.handleAddNewItem({
        name: "New Product",
        barcode: "BRC-1",
        quantity: 2,
        categoryId: "cat-1",
        uomId: "uom-1",
      });
    });

    await waitFor(() => {
      expect(itemPosts.length).toBe(1);
      expect(surplusPosts.length).toBe(1);
    });
    expect(itemPosts[0]).toMatchObject({
      name: "New Product",
      barcode: "BRC-1",
      quantity: 0,
      category_id: "cat-1",
      uom_id: "uom-1",
      location_id: "1",
    });
    expect(surplusPosts[0]).toMatchObject({
      item_id: "item-new",
      counted_quantity: 2,
    });
  });

  // contract guard (red until the save is routed to PATCH …/count):
  // a listed item must be saved through PATCH with StockTakeItem.id in the
  // path — the backend resolves that segment as StockTakeItem.id, NOT the
  // product id.
  it("saves a listed item via PATCH count with StockTakeItem.id in the path", async () => {
    const patches: { path: string; body: Record<string, unknown> }[] = [];
    server.use(
      http.patch(
        "/api/v1/stock-takes/:id/items/:itemId/count",
        async ({ request, params }) => {
          const body = (await request.json()) as Record<string, unknown>;
          patches.push({ path: params.itemId as string, body });
          return HttpResponse.json({
            id: params.itemId,
            counted_quantity: body.counted_quantity,
          });
        },
      ),
    );

    const { result } = await renderLoaded();

    act(() => {
      result.current.actions.handleSaveItem("item-1");
    });

    await waitFor(() => expect(patches.length).toBe(1));
    expect(patches[0].path).toBe("sti-1");
    expect(patches[0].path).not.toBe("item-1");
    expect(patches[0].body.counted_quantity).toBe(3);
  });

  // Counts are sent one at a time, so one that is never answered would hold
  // every count behind it.
  it("sends the next count once an unanswered one has run out of time", async () => {
    const posted: unknown[] = [];
    server.use(
      http.post("/api/v1/stock-takes/:id/items", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json({ id: "sti-new" }, { status: 201 });
      }),
    );

    const { result } = await renderLoaded();
    const { sent, runOutOfTime } = deafToTheFirst(
      (config) => config.method !== "get",
    );

    act(() => {
      result.current.actions.handleSaveItem("item-1");
      result.current.actions.handleQuantityChange("item-2", "4");
    });
    act(() => {
      result.current.actions.handleSaveItem("item-2");
    });
    await until(() => sent.length > 0);
    expect(sent).toHaveLength(1);
    expect(sent[0].timeout).toBe(REQUEST_TIMEOUT_MS);

    act(runOutOfTime);
    await until(() => posted.length === 1);

    expect(posted[0]).toMatchObject({ item_id: "item-2" });
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Cannot reach the server"),
    );
  });

  // contract (surplus): a product not on the stock take list must be
  // saved through POST …/items with the product (Item) id in the body.
  it("saves a surplus product via POST items with Item.id in the body", async () => {
    const posts: { body: Record<string, unknown> }[] = [];
    server.use(
      http.post("/api/v1/stock-takes/:id/items", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        posts.push({ body });
        return HttpResponse.json({ id: "sti-new", ...body }, { status: 201 });
      }),
    );

    const { result } = await renderLoaded();

    act(() => {
      result.current.actions.handleQuantityChange("item-2", "4");
    });
    act(() => {
      result.current.actions.handleSaveItem("item-2");
    });

    await waitFor(() => expect(posts.length).toBe(1));
    expect(posts[0].body.item_id).toBe("item-2");
    expect(posts[0].body.counted_quantity).toBe(4);
  });
  // Finishing is judged on the rows on screen. A find on a shelf is a save
  // like any other: while its request is out, Complete stays disabled.
  it("reports a save in flight while a found-on-shelf scan is writing", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post("/api/v1/stock-takes/:id/items", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        await gate;
        return HttpResponse.json({ id: "sti-new", ...body }, { status: 201 });
      }),
    );

    const { result } = await renderLoaded();
    expect(result.current.totals.isSavingCounts).toBe(false);

    act(() => {
      result.current.shelfCounting.countFoundOnShelf("item-2", {
        id: "shelf-1",
        path: "Kitchen / A",
      } as never);
    });
    await waitFor(() =>
      expect(result.current.totals.isSavingCounts).toBe(true),
    );

    release();
    await waitFor(() =>
      expect(result.current.totals.isSavingCounts).toBe(false),
    );
  });

  // Closing a shelf writes 0 into what nobody counted on it: while that
  // request is out, Complete stays disabled too.
  it("reports a save in flight while a shelf is being closed", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post(
        "/api/v1/stock-takes/:id/locations/:locationId/close",
        async ({ params }) => {
          await gate;
          return HttpResponse.json({
            location_id: String(params.locationId),
            path: "Kitchen / A",
            empty: true,
            counted_as_zero: 0,
            closed_by_name: "Ann Counter",
            closed_at: new Date().toISOString(),
          });
        },
      ),
    );

    const { result } = await renderLoaded();
    act(() => {
      result.current.shelfCounting.setShelf({
        id: "shelf-1",
        path: "Kitchen / A",
      } as never);
    });
    act(() => {
      void result.current.shelfCounting.closeShelf();
    });
    await waitFor(() =>
      expect(result.current.ending.confirmDialogProps.open).toBe(true),
    );
    expect(result.current.totals.isSavingCounts).toBe(false);

    act(() => result.current.ending.confirmDialogProps.onConfirm());
    await waitFor(() =>
      expect(result.current.totals.isSavingCounts).toBe(true),
    );

    release();
    await waitFor(() =>
      expect(result.current.totals.isSavingCounts).toBe(false),
    );
  });

  // A number typed into the box is one button press away from being a count,
  // and walking off the screen throws it away. Everything that summarises the
  // stock take therefore reads what the server holds.
  describe("a number typed but not saved", () => {
    const twoListedItems = {
      ...mockStockTake,
      items_count: 2,
      items: [
        {
          id: "sti-1",
          item_id: "item-1",
          name: "Test Item",
          system_quantity: 5,
          counted_quantity: 5,
        },
        {
          id: "sti-2",
          item_id: "item-2",
          name: "Second Item",
          system_quantity: 2,
          counted_quantity: null,
        },
      ],
    };

    beforeEach(() => {
      useFormGuardStore.getState().setDirtyForm(null);
      server.use(
        http.get("/api/v1/stock-takes/:id", () =>
          HttpResponse.json(twoListedItems),
        ),
      );
    });

    it("does not move the progress", async () => {
      const { result } = renderHook(() => useStockTakeCounting("st-1"), {
        wrapper: createWrapper().wrapper,
      });
      await waitFor(() => expect(result.current.totals.countedCount).toBe(1));

      act(() => {
        result.current.actions.handleQuantityChange("item-2", "20");
      });

      expect(result.current.drafts.countedQuantities["item-2"]).toBe("20");
      expect(result.current.totals.countedCount).toBe(1);
      expect(result.current.totals.progress).toBe(50);
    });

    it("is not counted as a discrepancy", async () => {
      const { result } = renderHook(() => useStockTakeCounting("st-1"), {
        wrapper: createWrapper().wrapper,
      });
      await waitFor(() => expect(result.current.totals.countedCount).toBe(1));
      expect(result.current.totals.discrepanciesCount).toBe(0);

      act(() => {
        result.current.actions.handleQuantityChange("item-2", "20");
      });

      expect(result.current.totals.discrepanciesCount).toBe(0);
      expect(result.current.drafts.hasDiscrepancy("item-2")).toBe(false);
      expect(result.current.drafts.getDiscrepancyType("item-2")).toBeNull();
    });

    it("is named on its own row and in the summary", async () => {
      const { result } = renderHook(() => useStockTakeCounting("st-1"), {
        wrapper: createWrapper().wrapper,
      });
      await waitFor(() => expect(result.current.totals.countedCount).toBe(1));
      // The drafts are seeded a tick after the server rows arrive; the first
      // line reads as saved once its count has been seeded.
      await waitFor(() =>
        expect(result.current.drafts.isUnsaved("item-1")).toBe(false),
      );
      expect(result.current.totals.unsavedCount).toBe(0);

      act(() => {
        result.current.actions.handleQuantityChange("item-2", "20");
      });

      expect(result.current.totals.unsavedCount).toBe(1);
      expect(result.current.drafts.isUnsaved("item-2")).toBe(true);
      expect(result.current.drafts.isUnsaved("item-1")).toBe(false);
    });

    it("reads a note typed on a counted line as unsaved, and a cleared one too", async () => {
      server.use(
        http.get("/api/v1/stock-takes/:id", () =>
          HttpResponse.json({
            ...twoListedItems,
            items: twoListedItems.items.map((line) =>
              line.item_id === "item-1"
                ? { ...line, notes: "Dented box" }
                : line,
            ),
          }),
        ),
      );
      const { result } = renderHook(() => useStockTakeCounting("st-1"), {
        wrapper: createWrapper().wrapper,
      });
      await waitFor(() => expect(result.current.totals.countedCount).toBe(1));
      // The hook settles the saved note a tick after the count appears.
      await waitFor(() =>
        expect(result.current.drafts.isUnsaved("item-1")).toBe(false),
      );

      act(() => {
        result.current.actions.setNotes((prev) => ({ ...prev, "item-1": "" }));
      });
      expect(result.current.drafts.isUnsaved("item-1")).toBe(true);

      act(() => {
        result.current.actions.setNotes((prev) => ({
          ...prev,
          "item-1": "Dented box",
        }));
      });
      expect(result.current.drafts.isUnsaved("item-1")).toBe(false);

      act(() => {
        result.current.actions.setNotes((prev) => ({
          ...prev,
          "item-1": "Torn lid",
        }));
      });
      expect(result.current.drafts.isUnsaved("item-1")).toBe(true);
    });

    it("holds the navigation gate until it is saved", async () => {
      const { result, unmount } = renderHook(
        () => useStockTakeCounting("st-1"),
        { wrapper: createWrapper().wrapper },
      );
      await waitFor(() => expect(result.current.totals.countedCount).toBe(1));
      expect(useFormGuardStore.getState().dirtyForm).toBeNull();

      act(() => {
        result.current.actions.handleQuantityChange("item-1", "7");
      });
      await waitFor(() =>
        expect(useFormGuardStore.getState().dirtyForm).not.toBeNull(),
      );

      // Typing the saved number back leaves nothing to lose.
      act(() => {
        result.current.actions.handleQuantityChange("item-1", "5");
      });
      await waitFor(() =>
        expect(useFormGuardStore.getState().dirtyForm).toBeNull(),
      );

      act(() => {
        result.current.actions.handleQuantityChange("item-1", "7");
      });
      await waitFor(() =>
        expect(useFormGuardStore.getState().dirtyForm).not.toBeNull(),
      );
      // Leaving the screen must not leave the gate closed behind it.
      unmount();
      expect(useFormGuardStore.getState().dirtyForm).toBeNull();
    });
  });
  // A stock take may carry a tolerance: a difference small enough that nobody
  // is expected to explain it. The rule lives next to the write, and the
  // screen reads the answer rather than working out its own — otherwise the
  // report and the counting screen disagree about the same count.
  describe("a stock take with a tolerance", () => {
    const withTolerance = (isDiscrepancy: number) => ({
      ...mockStockTake,
      tolerance_percent: 5,
      items_count: 1,
      items: [
        {
          id: "sti-1",
          item_id: "item-1",
          name: "Test Item",
          system_quantity: 100,
          counted_quantity: 103,
          is_discrepancy: isDiscrepancy,
        },
      ],
    });

    it("follows the server when a difference is inside the tolerance", async () => {
      server.use(
        http.get("/api/v1/stock-takes/:id", () =>
          HttpResponse.json(withTolerance(0)),
        ),
      );
      const { result } = renderHook(() => useStockTakeCounting("st-1"), {
        wrapper: createWrapper().wrapper,
      });
      await waitFor(() => expect(result.current.totals.countedCount).toBe(1));

      // 103 against 100 is a difference; inside a 5% tolerance it is not a
      // discrepancy, and the screen must not invent one.
      expect(result.current.drafts.hasDiscrepancy("item-1")).toBe(false);
      expect(result.current.drafts.getDiscrepancyType("item-1")).toBeNull();
      expect(result.current.totals.discrepanciesCount).toBe(0);
    });

    it("follows the server when the difference is outside it", async () => {
      server.use(
        http.get("/api/v1/stock-takes/:id", () =>
          HttpResponse.json(withTolerance(1)),
        ),
      );
      const { result } = renderHook(() => useStockTakeCounting("st-1"), {
        wrapper: createWrapper().wrapper,
      });
      await waitFor(() => expect(result.current.totals.countedCount).toBe(1));

      expect(result.current.drafts.hasDiscrepancy("item-1")).toBe(true);
      expect(result.current.drafts.getDiscrepancyType("item-1")).toBe(
        "surplus",
      );
      expect(result.current.totals.discrepanciesCount).toBe(1);
    });

    /** A unit found on another location of the count keeps its one row,
     * moved to where it was found, and the server flags it although the
     * number agrees. Read from the numbers alone it was no difference at
     * all, so the card hid the reason the tolerance then demanded and the
     * count could not be completed from this screen. Here it is what the
     * report calls it: goods nobody expected on this location. */
    it("calls a unit found away from its location a surplus here", async () => {
      server.use(
        http.get("/api/v1/stock-takes/:id", () =>
          HttpResponse.json({
            ...withTolerance(1),
            items: [
              {
                ...withTolerance(1).items[0],
                counted_quantity: 100,
                expected_location_id: "shelf-a",
              },
            ],
          }),
        ),
      );
      const { result } = renderHook(() => useStockTakeCounting("st-1"), {
        wrapper: createWrapper().wrapper,
      });
      await waitFor(() => expect(result.current.totals.countedCount).toBe(1));

      expect(result.current.drafts.getDiscrepancyType("item-1")).toBe(
        "surplus",
      );
    });
  });
});
