import type { ReactNode } from "react";
import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { server } from "@/test/mocks/server";
import { http, HttpResponse } from "msw";
import { usePickingSession } from "./usePickingSession";
import { queryKeys } from "@/hooks/queries/keys";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

/** The hook reads the shared query client, so it renders under a real one —
 *  the invalidation the sheet has to leave behind is read off that client,
 *  not off a spy. */
function renderPicking(recipeId = "recipe-1") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const rendered = renderHook(() => usePickingSession(recipeId), { wrapper });
  return { ...rendered, client };
}

const mockPickingStartResponse = {
  picking_session_id: "session-abc",
  recipe_name: "Pasta",
  servings: 2,
  items_to_pick: [
    {
      ingredient_id: "ing-1",
      name: "Spaghetti",
      quantity_to_pick: 200,
      uom_symbol: "g",
      recommended_item_id: null,
      location: "Pantry",
      fefo_days_left: null,
      fefo_expiry_date: null,
      status: "pending" as const,
    },
  ],
};

describe("usePickingSession", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    server.use(
      http.post("/api/v1/recipes/:id/picking/start", () =>
        HttpResponse.json(mockPickingStartResponse),
      ),
    );
  });

  it("starts in idle phase", () => {
    const { result } = renderPicking();
    expect(result.current.state.phase).toBe("idle");
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("transitions to active phase after startSession", async () => {
    const { result } = renderPicking();

    await act(async () => {
      await result.current.startSession(2);
    });

    expect(result.current.state.phase).toBe("active");
    expect(result.current.isLoading).toBe(false);
    if (result.current.state.phase === "active") {
      expect(result.current.state.items).toHaveLength(1);
      expect(result.current.state.session.picking_session_id).toBe(
        "session-abc",
      );
    }
  });

  it("sets error when startSession fails", async () => {
    server.use(
      http.post("/api/v1/recipes/:id/picking/start", () =>
        HttpResponse.json({ detail: "Recipe not found" }, { status: 404 }),
      ),
    );
    const { result } = renderPicking("bad-recipe");

    await act(async () => {
      await result.current.startSession(1);
    });

    expect(result.current.error).not.toBeNull();
    expect(result.current.state.phase).toBe("idle");
  });

  it("resets to idle phase via reset()", async () => {
    const { result } = renderPicking();

    await act(async () => {
      await result.current.startSession(2);
    });
    expect(result.current.state.phase).toBe("active");

    act(() => {
      result.current.reset();
    });
    expect(result.current.state.phase).toBe("idle");
    expect(result.current.error).toBeNull();
  });

  it("cancels session and transitions to cancelled phase", async () => {
    server.use(
      http.delete(
        "/api/v1/recipes/:id/picking/:sessionId",
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const { result } = renderPicking();

    await act(async () => {
      await result.current.startSession(2);
    });
    await act(async () => {
      await result.current.cancelSession();
    });

    expect(result.current.state.phase).toBe("cancelled");
  });

  it("ends the session in the database when the last ingredient is picked", async () => {
    // The sheet goes to "complete" only once the session is closed in the
    // database, so the card never shows "Completed ✓" while the session stays
    // `active`. A session left open would be cancelled by the next "Take from
    // stock", which puts every ingredient back on the shelf: a meal that had been
    // cooked, un-cooked, silently.
    let completeCalls = 0;
    server.use(
      http.post("/api/v1/recipes/:id/picking/:sessionId/scan", () =>
        HttpResponse.json({
          status: "picked",
          ingredient_id: "ing-1",
          ingredient_name: "Spaghetti",
          quantity_consumed: 200,
          uom_symbol: "g",
          session_complete: true,
          message: "picked",
        }),
      ),
      http.post("/api/v1/recipes/:id/picking/:sessionId/complete", () => {
        completeCalls += 1;
        return HttpResponse.json({
          status: "completed",
          session_id: "session-abc",
        });
      }),
    );
    const { result, client } = renderPicking();
    client.setQueryDefaults(queryKeys.stockQuants.all, { gcTime: Infinity });
    client.setQueryData(queryKeys.stockQuants.all, {});

    await act(async () => {
      await result.current.startSession(2);
    });
    await act(async () => {
      await result.current.scan({ item_id: "item-1" });
    });

    expect(completeCalls).toBe(1);
    expect(result.current.state.phase).toBe("complete");
    // The auto-finish rode on a pick that moved stock, so the views behind
    // the sheet refresh without waiting for the manual close.
    expect(client.getQueryState(queryKeys.stockQuants.all)?.isInvalidated).toBe(
      true,
    );
  });

  it("says when the session it opened was already in progress", async () => {
    server.use(
      http.post("/api/v1/recipes/:id/picking/start", () =>
        HttpResponse.json({ ...mockPickingStartResponse, resumed: true }),
      ),
    );
    const { result } = renderPicking();

    const session = await act(async () => result.current.startSession(2));

    expect(session?.resumed).toBe(true);
    expect(result.current.state.phase).toBe("active");
  });
});

/**
 * A take smaller than the recipe asks is not the whole ingredient. The scan
 * answer says how much is still needed, and the row has to keep it: the rest
 * can come off another record, now or after the session is resumed.
 */
describe("usePickingSession — a partial take", () => {
  beforeEach(() => {
    server.use(
      http.post("/api/v1/recipes/:id/picking/start", () =>
        HttpResponse.json(mockPickingStartResponse),
      ),
      // The sheet is read again after a partial take so the row points at
      // the record that still holds the rest, not the one just emptied.
      http.get("/api/v1/recipes/:id/picking/:sessionId", () =>
        HttpResponse.json({
          ...mockPickingStartResponse,
          items_to_pick: [
            {
              ...mockPickingStartResponse.items_to_pick[0],
              quantity_picked: 50,
              recommended_item_id: "item-2",
              status: "picked",
            },
          ],
        }),
      ),
    );
  });

  it("keeps what was taken on the row instead of ticking it off", async () => {
    server.use(
      http.post("/api/v1/recipes/:id/picking/:sessionId/scan", () =>
        HttpResponse.json({
          status: "picked",
          ingredient_id: "ing-1",
          ingredient_name: "Spaghetti",
          quantity_consumed: "50",
          uom_symbol: "g",
          ingredient_remaining_quantity: "150",
          session_complete: false,
          message: "picked",
        }),
      ),
    );
    const { result } = renderPicking();

    await act(async () => {
      await result.current.startSession(2);
    });
    await act(async () => {
      await result.current.scan({ item_id: "item-1" });
    });

    expect(result.current.state.phase).toBe("active");
    if (result.current.state.phase === "active") {
      const [row] = result.current.state.items;
      expect(row.status).toBe("picked");
      expect(row.quantity_picked).toBe(50);
      expect(row.quantity_to_pick).toBe(200);
      // The row now reaches for the record holding the missing part.
      expect(row.recommended_item_id).toBe("item-2");
    }
  });

  it("reads the checklist again after an undo, so the row names the shelf's record", async () => {
    // A partial take moves the row to the next record. Putting the take back
    // changes which record the shelf recommends first, and the row must not
    // keep naming the one it pointed at while the stock was short.
    let checklistReads = 0;
    server.use(
      http.post("/api/v1/recipes/:id/picking/:sessionId/scan", () =>
        HttpResponse.json({
          status: "picked",
          ingredient_id: "ing-1",
          ingredient_name: "Spaghetti",
          quantity_consumed: "50",
          uom_symbol: "g",
          ingredient_remaining_quantity: "150",
          session_complete: false,
          message: "picked",
        }),
      ),
      http.get("/api/v1/recipes/:id/picking/:sessionId", () => {
        checklistReads += 1;
        const afterTake = checklistReads === 1;
        return HttpResponse.json({
          ...mockPickingStartResponse,
          items_to_pick: [
            {
              ...mockPickingStartResponse.items_to_pick[0],
              status: afterTake ? "picked" : "pending",
              quantity_picked: afterTake ? 50 : 0,
              recommended_item_id: afterTake ? "item-2" : "item-1",
              location: afterTake ? "Lodówka" : "Półka A",
            },
          ],
        });
      }),
      http.post("/api/v1/recipes/:id/picking/:sessionId/undo", () =>
        HttpResponse.json({
          status: "undone",
          ingredient_id: "ing-1",
          ingredient_name: "Spaghetti",
          quantity_restored: "50",
          uom_symbol: "g",
          message: "undone",
        }),
      ),
    );
    const { result } = renderPicking();

    await act(async () => {
      await result.current.startSession(2);
    });
    await act(async () => {
      await result.current.scan({ item_id: "item-1" });
    });
    expect(result.current.state.phase).toBe("active");
    if (result.current.state.phase === "active") {
      expect(result.current.state.items[0].location).toBe("Lodówka");
    }

    await act(async () => {
      await result.current.undoPick("ing-1");
    });

    expect(result.current.state.phase).toBe("active");
    if (result.current.state.phase === "active") {
      const [row] = result.current.state.items;
      expect(row.location).toBe("Półka A");
      expect(row.status).toBe("pending");
      expect(row.quantity_picked).toBe(0);
      expect(checklistReads).toBe(2);
    }
  });

  it("adds the next record's take until the ingredient is complete", async () => {
    let scans = 0;
    server.use(
      http.post("/api/v1/recipes/:id/picking/:sessionId/scan", () => {
        scans += 1;
        return HttpResponse.json({
          status: "picked",
          ingredient_id: "ing-1",
          ingredient_name: "Spaghetti",
          quantity_consumed: scans === 1 ? "50" : "150",
          uom_symbol: "g",
          ingredient_remaining_quantity: scans === 1 ? "150" : null,
          session_complete: false,
          message: "picked",
        });
      }),
    );
    const { result } = renderPicking();

    await act(async () => {
      await result.current.startSession(2);
    });
    await act(async () => {
      await result.current.scan({ item_id: "item-1" });
    });
    await act(async () => {
      await result.current.scan({ item_id: "item-2" });
    });

    expect(result.current.state.phase).toBe("active");
    if (result.current.state.phase === "active") {
      expect(result.current.state.items[0].quantity_picked).toBe(200);
    }
  });
});

/**
 * The sheet takes stock off the shelf, and the screens behind it — an item
 * list, an item card, the movement ledger, the quants, the lots, the
 * recipe's own availability — are refetched once the scan lands, so none of
 * them keeps the shelf from before it. The sheet goes through the shared
 * invalidation, which covers them all.
 */
describe("usePickingSession — the stock views behind the sheet", () => {
  beforeEach(() => {
    server.use(
      http.post("/api/v1/recipes/:id/picking/start", () =>
        HttpResponse.json(mockPickingStartResponse),
      ),
    );
  });

  const stockSurfaces = (recipeId: string) => [
    queryKeys.items.all,
    queryKeys.stockMoves.all,
    queryKeys.stockQuants.all,
    queryKeys.stockLots.all,
    queryKeys.recipes.availability(recipeId, 2),
    queryKeys.recipes.available(),
  ];

  const seedOpenStockViews = (client: QueryClient, recipeId: string) => {
    for (const key of stockSurfaces(recipeId)) {
      // The harness collects a query the moment nothing observes it
      // (gcTime 0) and these have no component mounted; the per-key
      // override keeps them alive across the awaited calls so the
      // invalidation they carry can be read back.
      client.setQueryDefaults(key, { gcTime: Infinity });
      client.setQueryData(key, {});
    }
  };

  const expectEveryStockViewInvalidated = (
    client: QueryClient,
    recipeId: string,
  ) => {
    for (const key of stockSurfaces(recipeId)) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    }
  };

  it("invalidates them when a scan takes something off the shelf", async () => {
    server.use(
      http.post("/api/v1/recipes/:id/picking/:sessionId/scan", () =>
        HttpResponse.json({
          status: "picked",
          ingredient_id: "ing-1",
          ingredient_name: "Spaghetti",
          quantity_consumed: 200,
          uom_symbol: "g",
          session_complete: false,
          message: "picked",
        }),
      ),
    );
    const { result, client } = renderPicking();
    seedOpenStockViews(client, "recipe-1");

    await act(async () => {
      await result.current.startSession(2);
    });
    await act(async () => {
      await result.current.scan({ item_id: "item-1" });
    });

    expectEveryStockViewInvalidated(client, "recipe-1");
  });

  it("invalidates them when an undo puts the stock back", async () => {
    server.use(
      http.post("/api/v1/recipes/:id/picking/:sessionId/undo", () =>
        HttpResponse.json({
          status: "undone",
          ingredient_id: "ing-1",
          ingredient_name: "Spaghetti",
          quantity_restored: 200,
          uom_symbol: "g",
          message: "undone",
        }),
      ),
      // The undo re-reads the checklist, whose row now points at the record
      // the stock went back to.
      http.get("/api/v1/recipes/:id/picking/:sessionId", () =>
        HttpResponse.json(mockPickingStartResponse),
      ),
    );
    const { result, client } = renderPicking();
    seedOpenStockViews(client, "recipe-1");

    await act(async () => {
      await result.current.startSession(2);
    });
    await act(async () => {
      await result.current.undoPick("ing-1");
    });

    expectEveryStockViewInvalidated(client, "recipe-1");
  });

  it("invalidates them when a cancel puts every pick back", async () => {
    server.use(
      http.delete(
        "/api/v1/recipes/:id/picking/:sessionId",
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const { result, client } = renderPicking();
    seedOpenStockViews(client, "recipe-1");

    await act(async () => {
      await result.current.startSession(2);
    });
    await act(async () => {
      await result.current.cancelSession();
    });

    expectEveryStockViewInvalidated(client, "recipe-1");
  });

  it("has the recipe and the meal plans read again once a session opens", async () => {
    const { result, client } = renderPicking();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    await act(async () => {
      await result.current.startSession(2);
    });

    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.recipes.detail("recipe-1"),
      exact: true,
    });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.mealPlans.all(),
    });
  });

  it("leaves them alone when the scan was refused", async () => {
    server.use(
      http.post("/api/v1/recipes/:id/picking/:sessionId/scan", () =>
        HttpResponse.json({
          status: "unit_mismatch",
          ingredient_id: "ing-1",
          ingredient_name: "Spaghetti",
          quantity_consumed: null,
          session_complete: false,
          message: "no",
          unit_mismatch: {
            required_quantity: 200,
            required_uom: "g",
            available_quantity: 2,
            available_uom: "pcs",
          },
        }),
      ),
    );
    const { result, client } = renderPicking();
    seedOpenStockViews(client, "recipe-1");

    await act(async () => {
      await result.current.startSession(2);
    });
    await act(async () => {
      await result.current.scan({ item_id: "item-1" });
    });

    for (const key of stockSurfaces("recipe-1")) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    }
  });
});
