import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { serveLocations } from "@/test/serveLocations";
import { useDocumentScanner } from "./useDocumentScanner";

const scan = vi.hoisted(() => vi.fn());
let locationRequests: URLSearchParams[] = [];

vi.mock("@/lib/api/labels", () => ({ labelsApi: { scan } }));
vi.mock("@/hooks/useScanCamera", () => ({
  useTorchAvailable: () => false,
  useScanCamera: () => ({
    isCameraActive: false,
    scannerError: null,
    isTorchOn: false,
    toggleTorch: vi.fn(),
    restartCamera: vi.fn(),
  }),
}));
vi.mock("react-router-dom", () => ({ useNavigate: () => vi.fn() }));
// Keys with their options, so a test can read what a message was given.
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: object) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  }),
}));
const toastWarning = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    warning: toastWarning,
  }),
}));

describe("useDocumentScanner — a product's own label", () => {
  it("adds the labelled product as a line, with its own code", async () => {
    scan.mockResolvedValue({
      status: "assigned",
      label_code: "STM-EHBH",
      action: "show_quick_actions",
      item: {
        id: "item-1",
        name: "Lean Quark",
        barcode: "5901234123457",
        uom_id: "uom-1",
      },
    });
    const onAddOrIncrementLine = vi.fn();
    const { result } = renderHook(() =>
      useDocumentScanner({ onAddOrIncrementLine, onOpenQuickAdd: vi.fn() }),
    );

    await act(async () => {
      result.current.handleCodeScanned("http://host/s/STM-EHBH");
    });

    await waitFor(() => expect(onAddOrIncrementLine).toHaveBeenCalled());
    await waitFor(() => expect(result.current.scanLoading).toBe(false));
    expect(onAddOrIncrementLine.mock.calls[0][0]).toMatchObject({
      item_id: "item-1",
      name: "Lean Quark",
      barcode: "5901234123457",
    });
  });
});

describe("useDocumentScanner — a record's label scanned into a dispatch", () => {
  // The movement takes from the document's source, not from the shelf the
  // label names: a record from elsewhere would read one shelf's stock while
  // posting emptied another.
  const scanRecordAt = async (shelf: string, source: string) => {
    locationRequests = serveLocations([
      { id: "zone", name: "Zone", parent_id: null },
      { id: "bin-1", name: "Bin 1", parent_id: "zone" },
      { id: "loc-a", name: "Shelf A", parent_id: null },
      { id: "loc-b", name: "Shelf B", parent_id: null },
    ]);
    scan.mockResolvedValue({
      status: "assigned",
      label_code: "STM-EHBH",
      action: "show_quick_actions",
      item: {
        id: `item-at-${shelf}`,
        name: "Red Pesto",
        uom_id: null,
        quantity: 3,
        location_id: shelf,
        location_name: `Shelf ${shelf}`,
      },
    });
    toastWarning.mockClear();
    const onAddOrIncrementLine = vi.fn();
    const { result } = renderHook(() =>
      useDocumentScanner({
        onAddOrIncrementLine,
        onOpenQuickAdd: vi.fn(),
        stock: { locationId: source },
      }),
    );
    await act(async () => {
      result.current.handleCodeScanned("http://host/s/STM-EHBH");
    });
    await waitFor(() => expect(scan).toHaveBeenCalled());
    await waitFor(() => expect(result.current.scanLoading).toBe(false));
    return onAddOrIncrementLine;
  };

  it("refuses a record standing off the source, naming its shelf", async () => {
    const onAdd = await scanRecordAt("loc-b", "loc-a");

    await waitFor(() => expect(toastWarning).toHaveBeenCalledTimes(1));
    expect(onAdd).not.toHaveBeenCalled();
    expect(toastWarning.mock.calls[0][0]).toContain(
      "warehouse:scan.notInSource",
    );
    expect(toastWarning.mock.calls[0][0]).toContain(
      '"places":"Shelf loc-b (3)"',
    );
  });

  it.each([
    ["the source itself", "loc-a", "loc-a"],
    ["a shelf below the zone source", "bin-1", "zone"],
  ])("adds a record standing on %s", async (_where, shelf, source) => {
    const onAdd = await scanRecordAt(shelf, source);

    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0]).toMatchObject({
      item_id: `item-at-${shelf}`,
      onHand: { location_id: shelf },
    });
    expect(toastWarning).not.toHaveBeenCalled();
  });
});

describe("useDocumentScanner — a labelled record's batch", () => {
  it("puts the record's batch and expiry on the line", async () => {
    const expiry = new Date(Date.now() + 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    scan.mockResolvedValue({
      status: "assigned",
      label_code: "STM-EHBH",
      action: "show_quick_actions",
      item: {
        id: "item-1",
        name: "Lean Quark",
        barcode: "5901234123457",
        uom_id: "uom-1",
        lot_name: "L2612/B2",
        expiry_date: expiry,
      },
    });
    const onAddOrIncrementLine = vi.fn();
    const { result } = renderHook(() =>
      useDocumentScanner({ onAddOrIncrementLine, onOpenQuickAdd: vi.fn() }),
    );

    await act(async () => {
      result.current.handleCodeScanned("http://host/s/STM-EHBH");
    });

    await waitFor(() => expect(onAddOrIncrementLine).toHaveBeenCalled());
    expect(onAddOrIncrementLine.mock.calls[0][0]).toMatchObject({
      item_id: "item-1",
      batch_number: "L2612/B2",
      expiry_date: expiry,
    });
  });
});

describe("useDocumentScanner — a product scanned onto a receipt", () => {
  it("leaves the batch and expiry blank rather than copying an existing stock record", async () => {
    const expiry = new Date(Date.now() + 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    scan.mockResolvedValue({
      status: "product_stock",
      label_code: "5901234123457",
      action: "show_stock_actions",
      stock_summary: {
        total_quantity: 20,
        unit: "pcs",
        removal_strategy: "FEFO",
        template: { id: "tpl-1", name: "Dark chocolate" },
        items: [
          {
            id: "item-b2",
            location: "Main warehouse",
            location_id: "loc-a",
            lot: "L2612/B2",
            expiry_date: expiry,
            created_at: "2026-01-01T00:00:00",
            quantity: 20,
          },
        ],
      },
    });
    const onAddOrIncrementLine = vi.fn();
    const { result } = renderHook(() =>
      useDocumentScanner({
        onAddOrIncrementLine,
        onOpenQuickAdd: vi.fn(),
        stock: { locationId: undefined },
      }),
    );

    await act(async () => {
      result.current.handleCodeScanned("5901234123457");
    });

    await waitFor(() => expect(onAddOrIncrementLine).toHaveBeenCalled());
    expect(onAddOrIncrementLine.mock.calls[0][0]).toMatchObject({
      item_id: "item-b2",
      batch_number: "",
      expiry_date: "",
    });
  });
});

describe("useDocumentScanner — a supplier's code no product has", () => {
  it("opens the new product on the GTIN, not on the whole code", async () => {
    scan.mockResolvedValue({
      status: "unassigned",
      label_code: "5901234123457",
      action: "show_quick_add",
    });
    const onOpenQuickAdd = vi.fn();
    const { result } = renderHook(() =>
      useDocumentScanner({ onAddOrIncrementLine: vi.fn(), onOpenQuickAdd }),
    );

    await act(async () => {
      result.current.handleCodeScanned("(01)05901234123457(10)LOT-7");
    });

    await waitFor(() => expect(onOpenQuickAdd).toHaveBeenCalled());
    await waitFor(() => expect(result.current.scanLoading).toBe(false));
    expect(onOpenQuickAdd.mock.calls[0][0].barcode).toBe("5901234123457");
  });
});

describe("useDocumentScanner — a record's label and its stock", () => {
  const scanLabel = async (stock?: { locationId: string | null }) => {
    scan.mockResolvedValue({
      status: "assigned",
      label_code: "STM-EHBH",
      action: "show_quick_actions",
      item: {
        id: "item-1",
        name: "Lean Quark",
        quantity: "6",
        uom_id: "uom-1",
        uom: { symbol: "pcs" },
        location_name: "Fridge B",
      },
    });
    const onAddOrIncrementLine = vi.fn();
    const { result } = renderHook(() =>
      useDocumentScanner({
        onAddOrIncrementLine,
        onOpenQuickAdd: vi.fn(),
        stock,
      }),
    );
    await act(async () => {
      result.current.handleCodeScanned("STM-EHBH");
    });
    await waitFor(() => expect(onAddOrIncrementLine).toHaveBeenCalled());
    return onAddOrIncrementLine.mock.calls[0][0].onHand;
  };

  it("gives a line that takes the record the record's own figure", async () => {
    expect(await scanLabel({ locationId: "loc-a" })).toEqual({
      quantity: 6,
      uom_id: "uom-1",
      uom_symbol: "pcs",
      location_name: "Fridge B",
    });
  });

  it("gives a receipt's line no figure", async () => {
    expect(await scanLabel()).toBeUndefined();
  });
});

describe("useDocumentScanner — a shelf label", () => {
  it("does not treat an archived place as a shelf that can take goods", async () => {
    scan.mockResolvedValue({
      status: "archived",
      label_code: "LOC-KIG9",
      action: "show_archived_info",
      location: { id: "hala", name: "Hala B", icon: "📦", archived: true },
    });
    const onLocationScanned = vi.fn();
    const onAddOrIncrementLine = vi.fn();
    const { result } = renderHook(() =>
      useDocumentScanner({
        onAddOrIncrementLine,
        onOpenQuickAdd: vi.fn(),
        onLocationScanned,
      }),
    );

    await act(async () => {
      result.current.handleCodeScanned("LOC-KIG9");
    });

    // The resolver names the archived place and opens its page instead.
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        'elsewhere.archivedLocation {"name":"Hala B"}',
        expect.anything(),
      ),
    );
    expect(onLocationScanned).not.toHaveBeenCalled();
    expect(onAddOrIncrementLine).not.toHaveBeenCalled();
  });
});

describe("useDocumentScanner — a product scanned into a dispatch", () => {
  const record = (id: string, locationId: string, extra = {}) => ({
    id,
    location: `Shelf ${locationId}`,
    location_id: locationId,
    expiry_date: null,
    created_at: "2026-01-01T00:00:00",
    quantity: 5,
    ...extra,
  });

  const scanStock = async (
    items: unknown[],
    options: {
      sourceLocationId?: string;
      /** The line draws across the shelf's records, as a dispatch does. */
      merge?: boolean;
      strategy?: "FIFO" | "FEFO";
      /** The organization's places, as the server holds them. */
      places?: Array<{ id: string; name: string; parent_id?: string | null }>;
    },
  ) => {
    locationRequests = serveLocations(options.places ?? []);
    scan.mockResolvedValue({
      status: "product_stock",
      label_code: "5901234123457",
      action: "show_stock_actions",
      stock_summary: {
        total_quantity: 10,
        unit: "pcs",
        removal_strategy: options.strategy ?? "FIFO",
        template: { id: "tpl-1", name: "Lean Quark" },
        items,
      },
    });
    const onAddOrIncrementLine = vi.fn();
    const { result } = renderHook(() =>
      useDocumentScanner({
        onAddOrIncrementLine,
        onOpenQuickAdd: vi.fn(),
        stock: {
          locationId: options.sourceLocationId ?? null,
          merge: options.merge,
        },
      }),
    );
    await act(async () => {
      result.current.handleCodeScanned("5901234123457");
    });
    await waitFor(() => expect(result.current.scanLoading).toBe(false));
    await waitFor(() => expect(scan).toHaveBeenCalled());
    return onAddOrIncrementLine;
  };

  it("takes the record standing in the source location, not the newest anywhere", async () => {
    const onAdd = await scanStock(
      [
        record("elsewhere-newest", "loc-b", { created_at: "2026-03-01" }),
        record("here", "loc-a"),
      ],
      { sourceLocationId: "loc-a" },
    );

    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0].item_id).toBe("here");
  });

  it.each([
    { merge: true, holds: 7 },
    { merge: false, holds: 4 },
  ])(
    "says what the line may draw on (across records: $merge)",
    async ({ merge, holds }) => {
      const onAdd = await scanStock(
        [
          record("here", "loc-a", { available_quantity: 4 }),
          record("beside", "loc-a", {
            created_at: "2026-02-01",
            quantity: 3,
          }),
          record("elsewhere", "loc-b"),
        ],
        { sourceLocationId: "loc-a", merge },
      );

      await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
      expect(onAdd.mock.calls[0][0].onHand).toEqual({
        quantity: holds,
        uom_id: null,
        uom_symbol: "pcs",
        location_name: "Shelf loc-a",
        location_id: "loc-a",
      });
    },
  );

  it("marks the line as scanned, so a write-off knows the record was not chosen", async () => {
    const onAdd = await scanStock([record("here", "loc-a")], {
      sourceLocationId: "loc-a",
    });

    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0].meta_data).toEqual({
      warehouse: { scanned_product: true },
    });
  });

  it("takes a record on a shelf below the zone the document leaves from", async () => {
    // A dispatch from a zone takes from the shelves under it, and the record
    // a person scans there is one the confirmation can plan; refusing it as
    // "not in the source" sent them to pick the very shelf by hand.
    const onAdd = await scanStock(
      [
        record("outside", "loc-b", { created_at: "2025-12-01" }),
        record("below", "bin-1"),
      ],
      {
        sourceLocationId: "zone",
        places: [
          { id: "zone", name: "Zone", parent_id: null },
          { id: "bin-1", name: "Bin 1", parent_id: "zone" },
          { id: "loc-b", name: "Shelf B", parent_id: null },
        ],
      },
    );

    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0].item_id).toBe("below");
    // Only the shelves the product stands on were asked about: the zone's
    // own list is not read to find them.
    const asked = locationRequests.filter((request) => request.has("under"));
    expect(asked).toHaveLength(1);
    expect(asked[0].getAll("ids").sort()).toEqual(["bin-1", "loc-b"]);
  });

  it("skips an empty record on the shelf", async () => {
    const onAdd = await scanStock(
      [record("empty", "loc-a", { quantity: 0 }), record("full", "loc-a")],
      { sourceLocationId: "loc-a" },
    );

    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0].item_id).toBe("full");
  });

  it("takes the oldest record when the product leaves first in, first out", async () => {
    const onAdd = await scanStock(
      [
        record("newer", "loc-a", { created_at: "2026-02-01" }),
        record("older", "loc-a", { created_at: "2026-01-01" }),
      ],
      { sourceLocationId: "loc-a", strategy: "FIFO" },
    );

    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0].item_id).toBe("older");
  });

  it("takes the earliest best-before when the product leaves first expired, first out", async () => {
    const onAdd = await scanStock(
      [
        record("undated", "loc-a", { created_at: "2026-01-01" }),
        record("late", "loc-a", { expiry_date: "2027-06-01" }),
        record("soon", "loc-a", { expiry_date: "2026-11-01" }),
      ],
      { sourceLocationId: "loc-a", strategy: "FEFO" },
    );

    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0].item_id).toBe("soon");
  });

  it("names no batch, so the dispatch draws in its removal order", async () => {
    // A product's barcode is not a choice of batch: the record the scan lands
    // on (here the newer batch, entered first) only says the product stands
    // on the shelf, and a line pinned to it would be capped at its quantity.
    const inDays = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const onAdd = await scanStock(
      [
        record("b2", "loc-a", {
          created_at: "2026-01-01T00:00:00",
          expiry_date: inDays(190),
          lot: "L2612/B2",
          quantity: 16,
        }),
        record("a7", "loc-a", {
          created_at: "2026-02-01T00:00:00",
          expiry_date: inDays(87),
          lot: "L2612/A7",
          quantity: 20,
        }),
      ],
      { sourceLocationId: "loc-a", strategy: "FIFO" },
    );

    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0]).toMatchObject({
      batch_number: "",
      expiry_date: "",
    });
  });

  it("takes the opened record before a sealed one that expires sooner", async () => {
    const onAdd = await scanStock(
      [
        record("sealed", "loc-a", { expiry_date: "2026-11-01" }),
        record("opened", "loc-a", {
          expiry_date: "2027-06-01",
          opened_at: "2026-10-15T10:00:00",
        }),
      ],
      { sourceLocationId: "loc-a", strategy: "FEFO" },
    );

    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0].item_id).toBe("opened");
  });

  it("takes the opened record first in first in, first out too", async () => {
    const onAdd = await scanStock(
      [
        record("sealed", "loc-a", { created_at: "2026-01-01" }),
        record("opened", "loc-a", {
          created_at: "2026-02-01",
          opened_at: "2026-02-15T10:00:00",
        }),
      ],
      { sourceLocationId: "loc-a", strategy: "FIFO" },
    );

    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0].item_id).toBe("opened");
  });

  it("says so and adds nothing when the source location has none, naming where there is stock", async () => {
    toastWarning.mockClear();
    const onAdd = await scanStock([record("elsewhere", "loc-b")], {
      sourceLocationId: "loc-a",
    });

    await waitFor(() => expect(toastWarning).toHaveBeenCalledTimes(1));
    expect(onAdd).not.toHaveBeenCalled();
    expect(toastWarning.mock.calls[0][0]).toContain(
      "warehouse:scan.notInSource",
    );
  });

  it("names each place once with its summed quantity", async () => {
    toastWarning.mockClear();
    await scanStock(
      [
        record("a1", "loc-b", { quantity: 7, location: "Source A" }),
        record("c1", "loc-c", { quantity: 2, location: "Source C" }),
        record("a2", "loc-b", { quantity: 5, location: "Source A" }),
        record("a3", "loc-b", { quantity: 4, location: "Source A" }),
      ],
      { sourceLocationId: "loc-a" },
    );

    await waitFor(() => expect(toastWarning).toHaveBeenCalledTimes(1));
    expect(toastWarning.mock.calls[0][0]).toContain(
      '"places":"Source A (16), Source C (2)"',
    );
  });

  it("says there is no stock anywhere when every record is empty", async () => {
    toastWarning.mockClear();
    const onAdd = await scanStock([record("e", "loc-b", { quantity: 0 })], {
      sourceLocationId: "loc-a",
    });

    await waitFor(() => expect(toastWarning).toHaveBeenCalledTimes(1));
    expect(onAdd).not.toHaveBeenCalled();
    expect(toastWarning.mock.calls[0][0]).toContain(
      "warehouse:scan.notAnywhere",
    );
  });

  it("asks for the source first and adds nothing while none is chosen", async () => {
    toastWarning.mockClear();
    const onAdd = await scanStock([record("elsewhere", "loc-b")], {});

    await waitFor(() => expect(toastWarning).toHaveBeenCalledTimes(1));
    expect(onAdd).not.toHaveBeenCalled();
    expect(toastWarning.mock.calls[0][0]).toContain(
      "warehouse:scan.chooseSource",
    );
  });
});

describe("useDocumentScanner — a second piece read during the lookup", () => {
  it("adds a line piece for each read of the same code", async () => {
    const answers: (() => void)[] = [];
    scan.mockReset();
    scan.mockImplementation(
      () =>
        new Promise((resolve) => {
          answers.push(() =>
            resolve({
              status: "assigned",
              label_code: "STM-EHBH",
              action: "show_quick_actions",
              item: { id: "item-1", name: "Lean Quark", uom_id: "uom-1" },
            }),
          );
        }),
    );
    const onAddOrIncrementLine = vi.fn();
    const { result } = renderHook(() =>
      useDocumentScanner({ onAddOrIncrementLine, onOpenQuickAdd: vi.fn() }),
    );

    await act(async () => {
      result.current.handleCodeScanned("5901234123457");
      result.current.handleCodeScanned("5901234123457");
    });
    await act(async () => answers[0]());
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[1]());

    expect(onAddOrIncrementLine).toHaveBeenCalledTimes(2);
  });
});

describe("useDocumentScanner — a batch's label scanned into a dispatch", () => {
  const scanIntoDispatch = async (answer: () => Response, writeOff = false) => {
    server.use(http.get("/api/v1/warehouse/product-search", answer));
    scan.mockResolvedValue({
      status: "assigned",
      label_code: "STM-EHBH",
      action: "show_quick_actions",
      item: {
        id: "item-a",
        template_id: "tpl-1",
        name: "Flour",
        uom_id: null,
        quantity: 3,
        lot_name: "L-1",
        location_id: "loc-a",
        location_name: "Shelf A",
      },
    });
    const onAdd = vi.fn();
    const { result } = renderHook(() =>
      useDocumentScanner({
        onAddOrIncrementLine: onAdd,
        onOpenQuickAdd: vi.fn(),
        stock: { locationId: "loc-a", merge: true, writeOff },
      }),
    );
    await act(async () => {
      result.current.handleCodeScanned("http://host/s/STM-EHBH");
    });
    await waitFor(() => expect(onAdd).toHaveBeenCalled());
    return onAdd.mock.calls[0][0];
  };

  it.each([
    ["the batch of a label that names one", "L-1", false, 5, "L-1"],
    ["the batch on a write-off too", "L-1", true, 5, "L-1"],
  ])("counts %s", async (_what, batch, writeOff, quantity, number) => {
    const row = (item_id: string, available_quantity: number) => ({
      item_id,
      name: "Flour",
      location_id: "loc-a",
      available_quantity,
      batch_number: batch,
      shelf_quantity: 9,
      lot_quantity: 5,
    });
    const line = await scanIntoDispatch(
      () => HttpResponse.json([row("item-b", 2), row("item-a", 3)]),
      writeOff,
    );

    expect(line.onHand).toMatchObject({ quantity, number });
  });

  it("adds the line with no figure when the shelf cannot be read", async () => {
    const line = await scanIntoDispatch(
      () => new HttpResponse(null, { status: 500 }),
    );

    expect(line.item_id).toBe("item-a");
    expect(line.onHand).toBeUndefined();
  });
});
