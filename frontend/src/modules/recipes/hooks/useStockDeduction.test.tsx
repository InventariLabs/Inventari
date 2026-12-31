/**
 * The deduction walks the same road the picking sheet walks — start, tick
 * every row the checklist can name off its recommended item, complete — and
 * it trusts the server's answer on every row: what the server refused stays
 * untaken, whatever the loop wished it had taken.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useStockDeduction } from "./useStockDeduction";
import { queryKeys } from "@/hooks/queries/keys";
import { readPickedRun } from "../pickedRun";
import type {
  PickingItem,
  PickingScanResponse,
  PickingStartResponse,
} from "../types/core";

const mocks = vi.hoisted(() => ({
  startPicking: vi.fn(),
  scanPicking: vi.fn(),
  completePicking: vi.fn(),
  readPicking: vi.fn(),
}));

vi.mock("../api/recipes", () => ({
  recipesApi: {
    startPicking: mocks.startPicking,
    scanPicking: mocks.scanPicking,
    completePicking: mocks.completePicking,
    readPicking: mocks.readPicking,
  },
}));

function row(overrides: Partial<PickingItem>): PickingItem {
  return {
    ingredient_id: "ing-1",
    name: "Flour",
    quantity_to_pick: 500,
    quantity_picked: 0,
    uom_symbol: "g",
    recommended_item_id: "item-1",
    location: "Pantry",
    fefo_days_left: null,
    fefo_expiry_date: null,
    status: "pending",
    is_linked: true,
    ...overrides,
  };
}

function pickedResult(
  overrides: Partial<PickingScanResponse> = {},
): PickingScanResponse {
  return {
    status: "picked",
    ingredient_id: "ing-1",
    ingredient_name: "Flour",
    quantity_consumed: "500.000",
    uom_symbol: "g",
    item_remaining_quantity: "0.000",
    session_complete: false,
    opened_suggestion: null,
    candidates: null,
    fefo_mismatch_days_left: null,
    fefo_recommended_item_id: null,
    fefo_recommended_expiry_date: null,
    fefo_scanned_item_id: null,
    unit_mismatch: null,
    ...overrides,
  };
}

function startResponse(
  rows: PickingItem[],
  overrides: Partial<PickingStartResponse> = {},
): PickingStartResponse {
  return {
    picking_session_id: "sess-1",
    recipe_name: "Pancakes",
    servings: 4,
    resumed: false,
    items_to_pick: rows,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  mocks.startPicking.mockReset();
  mocks.scanPicking.mockReset();
  mocks.completePicking.mockReset();
  mocks.startPicking.mockResolvedValue(startResponse([row({})]));
  mocks.scanPicking.mockResolvedValue(pickedResult());
  mocks.completePicking.mockResolvedValue({ status: "completed" });
});

/** The hook reads the shared query client, so it renders under a real one —
 *  the invalidation the walk has to leave behind is read off that client. */
function renderDeduction(recipeId = "r-1") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const rendered = renderHook(() => useStockDeduction(recipeId), { wrapper });
  return { ...rendered, client };
}

const stockSurfaces = (recipeId: string) => [
  queryKeys.items.all,
  queryKeys.stockMoves.all,
  queryKeys.stockQuants.all,
  queryKeys.stockLots.all,
  queryKeys.recipes.availability(recipeId, 4),
  queryKeys.recipes.available(),
];

/** The harness collects a query the moment nothing observes it (gcTime 0)
 *  and these have no component mounted; the per-key override keeps them
 *  alive across the awaited walk so the invalidation can be read back. */
const seedStockViews = (client: QueryClient, recipeId: string) => {
  for (const key of stockSurfaces(recipeId)) {
    client.setQueryDefaults(key, { gcTime: Infinity });
    client.setQueryData(key, {});
  }
};

describe("useStockDeduction — the run kept for the dinner's entry", () => {
  const deductOne = async () => {
    mocks.startPicking.mockResolvedValue(
      startResponse([row({ substitute_name: "Spelt flour" })]),
    );
    mocks.completePicking.mockResolvedValue({ status: "completed" });
    const { result } = renderDeduction();
    await act(() => result.current.deduct(4, "failed"));
  };

  it("is kept with what stood in for what once stock moved", async () => {
    mocks.scanPicking.mockResolvedValue(pickedResult());
    await deductOne();

    expect(readPickedRun("r-1")).toEqual({
      sessionId: "sess-1",
      substitutes: { "ing-1": "Spelt flour" },
    });
  });

  it("is not kept when nothing left the shelf", async () => {
    mocks.scanPicking.mockResolvedValue(
      pickedResult({ status: "already_picked" }),
    );
    await deductOne();

    expect(readPickedRun("r-1")).toBeUndefined();
  });
});

describe("useStockDeduction", () => {
  it("starts a session, scans each pending row by its recommendation, completes", async () => {
    mocks.startPicking.mockResolvedValue(
      startResponse([
        row({ ingredient_id: "a", recommended_item_id: "item-a" }),
        row({ ingredient_id: "b", recommended_item_id: "item-b" }),
      ]),
    );
    const { result } = renderDeduction();

    let outcome!: Awaited<ReturnType<typeof result.current.deduct>>;
    await act(async () => {
      outcome = await result.current.deduct(4, "failed");
    });

    expect(mocks.startPicking).toHaveBeenCalledWith("r-1", 4);
    expect(mocks.scanPicking).toHaveBeenCalledWith("r-1", "sess-1", {
      item_id: "item-a",
    });
    expect(mocks.scanPicking).toHaveBeenCalledWith("r-1", "sess-1", {
      item_id: "item-b",
    });
    expect(mocks.completePicking).toHaveBeenCalledWith("r-1", "sess-1");
    expect(outcome).toMatchObject({
      kind: "done",
      outcome: { sessionId: "sess-1", taken: 2, notTaken: [] },
    });
  });

  it("leaves a refused row untaken and says which one and why", async () => {
    mocks.startPicking.mockResolvedValue(
      startResponse([
        row({
          ingredient_id: "a",
          name: "Flour",
          recommended_item_id: "item-a",
        }),
        row({
          ingredient_id: "b",
          name: "Milk",
          recommended_item_id: "item-b",
        }),
      ]),
    );
    mocks.scanPicking
      .mockResolvedValueOnce(pickedResult())
      .mockResolvedValueOnce(
        pickedResult({
          status: "unit_mismatch",
          ingredient_id: "b",
          ingredient_name: "Milk",
          quantity_consumed: null,
          unit_mismatch: {
            required_quantity: 0.5,
            required_uom: "l",
            available_quantity: 2,
            available_uom: "pcs",
          },
        }),
      );
    const { result } = renderDeduction();

    let outcome!: Awaited<ReturnType<typeof result.current.deduct>>;
    await act(async () => {
      outcome = await result.current.deduct(4, "failed");
    });

    expect(outcome.kind).toBe("done");
    if (outcome.kind !== "done") return;
    expect(outcome.outcome.taken).toBe(1);
    expect(outcome.outcome.notTaken).toEqual([
      {
        name: "Milk",
        reason: "unit_mismatch",
        taken: 0,
        missing: 500,
        uom: "g",
        detail: {
          required: "0.5",
          requiredUom: "l",
          available: "2",
          availableUom: "pcs",
        },
      },
    ]);
    // The refused row does not stop the road: the session still completes.
    expect(mocks.completePicking).toHaveBeenCalledWith("r-1", "sess-1");
  });

  it("never scans a row the shelf cannot name", async () => {
    mocks.startPicking.mockResolvedValue(
      startResponse([
        row({
          ingredient_id: "a",
          status: "missing",
          recommended_item_id: null,
        }),
        row({
          ingredient_id: "b",
          name: "Salt",
          status: "pending",
          recommended_item_id: "item-b",
        }),
        row({ ingredient_id: "c", status: "skipped", name: "Water" }),
      ]),
    );
    const { result } = renderDeduction();

    let outcome!: Awaited<ReturnType<typeof result.current.deduct>>;
    await act(async () => {
      outcome = await result.current.deduct(2, "failed");
    });

    expect(mocks.scanPicking).toHaveBeenCalledTimes(1);
    expect(mocks.scanPicking).toHaveBeenCalledWith("r-1", "sess-1", {
      item_id: "item-b",
    });
    if (outcome.kind !== "done") return;
    expect(outcome.outcome.taken).toBe(1);
    expect(outcome.outcome.notTaken).toEqual([
      {
        name: "Flour",
        reason: "nothing_on_shelf",
        taken: 0,
        missing: 500,
        uom: "g",
      },
    ]);
  });

  it("refuses to deduct under an older session opened for other servings", async () => {
    mocks.startPicking.mockResolvedValue(
      startResponse([row({})], { resumed: true, servings: 8 }),
    );
    const { result } = renderDeduction();

    let outcome!: Awaited<ReturnType<typeof result.current.deduct>>;
    await act(async () => {
      outcome = await result.current.deduct(4, "failed");
    });

    expect(outcome).toEqual({ kind: "blocked" });
    expect(mocks.scanPicking).not.toHaveBeenCalled();
    expect(mocks.completePicking).not.toHaveBeenCalled();
  });

  it("a retry walks on over the rows the first pass already took", async () => {
    mocks.startPicking.mockResolvedValue(
      startResponse(
        [
          row({ ingredient_id: "a", status: "picked" }),
          row({ ingredient_id: "b", recommended_item_id: "item-b" }),
        ],
        { resumed: true },
      ),
    );
    const { result } = renderDeduction();

    let outcome!: Awaited<ReturnType<typeof result.current.deduct>>;
    await act(async () => {
      outcome = await result.current.deduct(4, "failed");
    });

    // The picked row is not scanned again (that would read "already picked");
    // the resumed session's own servings let the retry proceed.
    expect(mocks.scanPicking).toHaveBeenCalledTimes(1);
    if (outcome.kind !== "done") return;
    expect(outcome.outcome.taken).toBe(2);
  });

  it("reports how far a mid-run failure got, with the session it broke on", async () => {
    mocks.startPicking.mockResolvedValue(
      startResponse([
        row({ ingredient_id: "a", recommended_item_id: "item-a" }),
        row({ ingredient_id: "b", recommended_item_id: "item-b" }),
      ]),
    );
    mocks.scanPicking
      .mockResolvedValueOnce(pickedResult())
      .mockRejectedValueOnce(new Error("network gone"));
    const { result } = renderDeduction();

    let outcome!: Awaited<ReturnType<typeof result.current.deduct>>;
    await act(async () => {
      outcome = await result.current.deduct(4, "the road broke");
    });

    // A transport failure is not an API refusal — the reader gets the screen's
    // own sentence, not the raw error text (extractApiError's contract).
    expect(outcome).toEqual({
      kind: "failed",
      message: "the road broke",
      sessionId: "sess-1",
      taken: 1,
      total: 2,
    });
    expect(mocks.completePicking).not.toHaveBeenCalled();
  });

  it("completing the session counts as taken across the whole checklist", async () => {
    mocks.startPicking.mockResolvedValue(
      startResponse([
        row({ ingredient_id: "a" }),
        row({ ingredient_id: "b" }),
        row({ ingredient_id: "c" }),
        row({ ingredient_id: "w", status: "skipped", name: "Water" }),
      ]),
    );
    const { result } = renderDeduction();

    let outcome!: Awaited<ReturnType<typeof result.current.deduct>>;
    await act(async () => {
      outcome = await result.current.deduct(4, "failed");
    });

    if (outcome.kind !== "done") return;
    // The skipped row (a zero-quantity ingredient) belongs to no dinner.
    expect(outcome.outcome.taken).toBe(3);
  });
});

/**
 * The walk is a picking session without a sheet, and the shelves behind it
 * need the same news: an item list opened before the deduction sat under a
 * five-minute staleTime with no refetch on focus, so it showed the stock
 * from before the meal for as long as the reader stayed on it.
 */
describe("useStockDeduction — the stock views the walk moved", () => {
  it("invalidates them when the walk took something off the shelf", async () => {
    const { result, client } = renderDeduction();
    seedStockViews(client, "r-1");

    await act(async () => {
      await result.current.deduct(4, "failed");
    });

    for (const key of stockSurfaces("r-1")) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    }
  });

  it("invalidates them when a mid-run failure had already taken something", async () => {
    // The screen says what was taken stays taken — that has to be true of
    // the item list too, not only of the server.
    mocks.startPicking.mockResolvedValue(
      startResponse([
        row({ ingredient_id: "a", recommended_item_id: "item-a" }),
        row({ ingredient_id: "b", recommended_item_id: "item-b" }),
      ]),
    );
    mocks.scanPicking
      .mockResolvedValueOnce(pickedResult())
      .mockRejectedValueOnce(new Error("network gone"));
    const { result, client } = renderDeduction();
    seedStockViews(client, "r-1");

    await act(async () => {
      await result.current.deduct(4, "the road broke");
    });

    for (const key of stockSurfaces("r-1")) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    }
  });

  it("leaves them alone when the walk never touched the shelf", async () => {
    // A session opened for other servings is somebody else's half-finished
    // checklist: this walk refuses to touch it, so no stock view moves.
    mocks.startPicking.mockResolvedValue(
      startResponse([row({})], { resumed: true, servings: 8 }),
    );
    const { result, client } = renderDeduction();
    seedStockViews(client, "r-1");

    await act(async () => {
      await result.current.deduct(4, "failed");
    });

    for (const key of stockSurfaces("r-1")) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    }
  });

  describe("an ingredient one record does not hold", () => {
    const milk = (overrides: Partial<PickingItem> = {}) =>
      row({
        name: "Milk",
        quantity_to_pick: 500,
        uom_symbol: "ml",
        recommended_item_id: "carton-300",
        ...overrides,
      });
    const leaves = (left: string | null) =>
      pickedResult({ ingredient_remaining_quantity: left });
    const nextIs = (record: string | null) =>
      startResponse([
        milk({
          status: "picked",
          quantity_picked: 300,
          recommended_item_id: record,
        }),
      ]);
    const scanned = () =>
      mocks.scanPicking.mock.calls.map((call) => call[2].item_id);

    async function deduct() {
      const { result } = renderDeduction();
      let outcome!: Awaited<ReturnType<typeof result.current.deduct>>;
      await act(async () => {
        outcome = await result.current.deduct(4, "failed");
      });
      if (outcome.kind !== "done") throw new Error(outcome.kind);
      return outcome.outcome;
    }

    beforeEach(() => {
      mocks.startPicking.mockResolvedValue(startResponse([milk()]));
      mocks.completePicking.mockResolvedValue({ status: "completed" });
    });

    it("takes the rest off the record the server recommends next", async () => {
      mocks.scanPicking
        .mockResolvedValueOnce(leaves("200.000"))
        .mockResolvedValueOnce(leaves(null));
      mocks.readPicking.mockResolvedValue(nextIs("carton-1000"));

      const outcome = await deduct();

      expect(scanned()).toEqual(["carton-300", "carton-1000"]);
      expect(outcome.taken).toBe(1);
      expect(outcome.notTaken).toEqual([]);
    });

    it("says what is missing when the stock runs out first", async () => {
      mocks.scanPicking.mockResolvedValue(leaves("200.000"));
      mocks.readPicking.mockResolvedValue(nextIs(null));

      const outcome = await deduct();

      expect(outcome.notTaken).toEqual([
        { name: "Milk", reason: "short", taken: 300, missing: 200, uom: "ml" },
      ]);
      expect(outcome.movedStock).toBe(true);
      expect(mocks.completePicking).toHaveBeenCalled();
    });

    it("finishes a row an earlier pass took only part of", async () => {
      mocks.startPicking.mockResolvedValue(
        startResponse(
          [
            milk({
              status: "picked",
              quantity_picked: 300,
              recommended_item_id: "carton-1000",
            }),
          ],
          { resumed: true },
        ),
      );
      mocks.scanPicking.mockResolvedValue(leaves(null));

      const outcome = await deduct();

      expect(scanned()).toEqual(["carton-1000"]);
      expect(outcome.taken).toBe(1);
    });

    it("goes on to the next record when the recommended one was emptied", async () => {
      // Two rows on one product: the first used up what the second was offered.
      mocks.scanPicking
        .mockResolvedValueOnce(pickedResult({ status: "not_in_stock" }))
        .mockResolvedValueOnce(leaves(null));
      mocks.readPicking.mockResolvedValue(
        startResponse([milk({ recommended_item_id: "carton-1000" })]),
      );

      const outcome = await deduct();

      expect(scanned()).toEqual(["carton-300", "carton-1000"]);
      expect(outcome.taken).toBe(1);
    });
  });
});

describe("useStockDeduction — a line cooked with a substitute", () => {
  it("names the substitute on a row that came back untaken", async () => {
    mocks.startPicking.mockResolvedValue(
      startResponse([
        row({
          name: "Parmesan",
          substitute_name: "Gouda",
          recommended_item_id: null,
        }),
      ]),
    );
    mocks.completePicking.mockResolvedValue({});
    const { result } = renderHook(() => useStockDeduction("r1"), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    const done = await act(() => result.current.deduct(4, "failed"));

    expect(done).toMatchObject({
      kind: "done",
      outcome: { notTaken: [{ name: "Gouda", reason: "nothing_on_shelf" }] },
    });
  });
});
