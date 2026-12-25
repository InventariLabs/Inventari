import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { signInWith, signOut } from "@/test/auth";
import type { Item } from "@/types";

type MutateOptions = {
  onSuccess?: (result: unknown) => void;
  onError?: (error: unknown) => void;
};

const mocks = vi.hoisted(() => ({
  consumeMutate: vi.fn(),
  consumeMutateAsync: vi.fn(),
  discardMutateAsync: vi.fn(),
  quantityMutate: vi.fn(),
  moveMutate: vi.fn(),
  deleteMutateAsync: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("react-router-dom", () => ({ useNavigate: () => vi.fn() }));

vi.mock("@/utils/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), debug: vi.fn(), info: vi.fn() },
}));

vi.mock("./useItemMutations", () => ({
  useConsumeItem: () => ({
    mutate: mocks.consumeMutate,
    mutateAsync: mocks.consumeMutateAsync,
    isPending: false,
  }),
  useDiscardItem: () => ({
    mutate: vi.fn(),
    mutateAsync: mocks.discardMutateAsync,
    isPending: false,
  }),
  useUpdateItem: () => ({ mutateAsync: vi.fn() }),
  useAddItemQuantity: () => ({
    mutate: mocks.quantityMutate,
    isPending: false,
  }),
  useMoveItem: () => ({
    mutate: mocks.moveMutate,
    isPending: false,
    variables: null,
  }),
  useDeleteItem: () => ({
    mutateAsync: mocks.deleteMutateAsync,
    isPending: false,
  }),
}));

import { useItemQuickActions } from "./useItemQuickActions";
import { buildItem, buildItemCategory } from "@/test/factories/item";

function item(over: Partial<Item> = {}): Item {
  return buildItem({
    id: "item-1",
    name: "Rice",
    quantity: "2",
    uom: null,
    category: null,
    ...over,
  });
}

function lastOptions(mock: ReturnType<typeof vi.fn>): MutateOptions {
  return mock.mock.calls.at(-1)?.[1] as MutateOptions;
}

function render(
  record: Item,
  opts: { onDeleted?: () => void; inVirtualPlace?: boolean } = {},
) {
  const onDone = vi.fn();
  const onMove = vi.fn();
  const onEdit = vi.fn();
  const onStockAlert = vi.fn();
  const view = renderHook(() =>
    useItemQuickActions(record, {
      onDone,
      onMove,
      onEdit,
      onStockAlert,
      ...opts,
    }),
  );
  const action = (id: string) =>
    view.result.current.actions.find((a) => a.id === id);
  return { ...view, onDone, onMove, onEdit, onStockAlert, action };
}

/**
 * The quick actions shared by the product card and the product page: what
 * each one is offered on, what it sends, what it says on success and on
 * failure, and that the delete dialog closes only on a delete that happened.
 * A wrong permission check offers erasing to a reader who may only top up; a
 * dropped onError leaves a failed click silent.
 */
describe("useItemQuickActions — offers, results and the delete dialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signInWith(["items:read", "items:write", "items:delete", "locations:read"]);
  });

  afterEach(() => signOut());

  it.each([
    { key: "locations:read" },
    { key: "warehouse:read" },
    { key: "equipment:read" },
    { key: null },
  ])(
    "offers move to a writer only with a key that lists locations: $key",
    ({ key }) => {
      signInWith(["items:read", "items:write", ...(key ? [key] : [])]);
      const { action } = render(item());

      expect(action("move") !== undefined).toBe(key !== null);
      expect(action("consume")).toBeDefined();
    },
  );

  it("offers nothing to a read-only account", () => {
    signInWith(["items:read"]);
    const { result } = render(item());
    expect(result.current.actions).toEqual([]);
  });

  it("offers consume, +1, move, the alert, edit and delete on a product, delete only with items:delete", () => {
    const { result } = render(item());
    expect(result.current.actions.map((a) => a.id)).toEqual([
      "consume",
      "add_one",
      "move",
      "stock_alert",
      "edit",
      "discard",
    ]);
    expect(result.current.vocabularyNote).toBeNull();

    signInWith(["items:read", "items:write", "locations:read"]);
    const { result: withoutDelete } = render(item());
    expect(withoutDelete.current.actions.map((a) => a.id)).not.toContain(
      "discard",
    );
  });

  it("speaks an asset's vocabulary and offers no consume or added unit on equipment", () => {
    const { result } = render(
      item({
        category: { context_tag: "equipment" },
      } as unknown as Partial<Item>),
    );
    expect(result.current.actions.map((a) => a.id)).toEqual([
      "move",
      "stock_alert",
      "edit",
      "discard",
    ]);
    expect(result.current.vocabularyNote).toEqual(expect.any(String));
    expect(result.current.deleteDialog.isEquipment).toBe(true);
  });

  it("speaks an asset's vocabulary for an uncategorized record the register lists by its namespace", () => {
    // The register lists an uncategorized record carrying the equipment
    // namespace, JSON null included. The sheet's verbs follow the register,
    // so the record is offered the asset's, never the product's.
    const { result } = render(
      item({ metadata: { equipment: null } } as unknown as Partial<Item>),
    );
    expect(result.current.actions.map((a) => a.id)).toEqual([
      "move",
      "stock_alert",
      "edit",
      "discard",
    ]);
    expect(result.current.vocabularyNote).toEqual(expect.any(String));
  });

  it("offers no added unit on a product carrying a serial number", () => {
    // One serial number names one unit, so a second is not offered from the
    // row; the API refuses one that is asked for anyway.
    const { action } = render(item({ serial_number: "SN-ONE-1" }));
    expect(action("add_one")).toBeUndefined();
  });

  it("keeps product vocabulary on a record filed under an ordinary category", () => {
    // The category speaks first, as it does in the register: filing the
    // record under an ordinary category makes it a product whatever its
    // metadata still carries.
    const { result } = render(
      item({
        category: { context_tag: null },
        metadata: { equipment: { equipment_status: "AVAILABLE" } },
      } as unknown as Partial<Item>),
    );
    expect(result.current.actions.map((a) => a.id)).toEqual([
      "consume",
      "add_one",
      "move",
      "stock_alert",
      "edit",
      "discard",
    ]);
    expect(result.current.vocabularyNote).toBeNull();
  });

  it("keeps the note about the actions from an account offered none", () => {
    signInWith(["items:read"]);
    const { result } = render(
      item({
        category: { context_tag: "equipment" },
      } as unknown as Partial<Item>),
    );
    expect(result.current.actions).toEqual([]);
    expect(result.current.vocabularyNote).toBeNull();
  });

  it("disables consume on an empty record", () => {
    const { action } = render(item({ quantity: "0" }));
    expect(action("consume")?.disabled).toBe(true);
  });

  it("says a consume used the record up, or what is left", async () => {
    mocks.consumeMutateAsync.mockResolvedValueOnce({
      quantity: "0",
      is_deleted: false,
    });
    const { action, result, onDone } = render(item());
    act(() => action("consume")!.onClick());
    await act(async () => {
      await result.current.consumeDialog.onConfirm(1, "USED");
    });
    expect(toast.success).toHaveBeenLastCalledWith(
      "Product has been used up",
      expect.any(Object),
    );

    mocks.consumeMutateAsync.mockResolvedValueOnce({
      quantity: "1",
      uom: { symbol: "pcs" },
      is_deleted: false,
    });
    act(() => action("consume")!.onClick());
    await act(async () => {
      await result.current.consumeDialog.onConfirm(1, "USED");
    });
    expect(toast.success).toHaveBeenLastCalledWith(
      "Removed 1 pcs. — 1 pcs. left",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Undo" }),
      }),
    );
    expect(onDone).toHaveBeenCalledTimes(2);
  });

  it("asks how much on a record holding less than one unit instead of sending a 1 it would refuse", async () => {
    mocks.consumeMutateAsync.mockResolvedValue({ quantity: "0" });
    const record = item({ quantity: "0.5" });
    const { action, result, onDone } = render(record);
    act(() => action("consume")!.onClick());
    expect(mocks.consumeMutate).not.toHaveBeenCalled();
    expect(result.current.consumeDialog.item).toBe(record);

    await act(() => result.current.consumeDialog.onConfirm(0.5, "USED"));
    expect(mocks.consumeMutateAsync).toHaveBeenCalledWith({
      itemId: "item-1",
      quantity: 0.5,
      reason: "USED",
      notes: undefined,
    });
    expect(result.current.consumeDialog.item).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("sends a disposal reason picked in the amount dialog to discard, not consume", async () => {
    mocks.discardMutateAsync.mockResolvedValue({ quantity: "0" });
    const { action, result, onDone } = render(item({ quantity: "0.5" }));
    act(() => action("consume")!.onClick());

    await act(() => result.current.consumeDialog.onConfirm(0.5, "DAMAGED"));
    expect(mocks.discardMutateAsync).toHaveBeenCalledWith({
      itemId: "item-1",
      quantity: 0.5,
      reason: "DAMAGED",
      notes: undefined,
    });
    expect(mocks.consumeMutateAsync).not.toHaveBeenCalled();
    // The dialog's answer is said back, as the product list does.
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("keeps the amount dialog open and reports a failed consume to it", async () => {
    mocks.consumeMutateAsync.mockRejectedValueOnce(new Error("x"));
    const { action, result, onDone } = render(item());
    act(() => action("consume")!.onClick());
    await act(async () => {
      await expect(
        result.current.consumeDialog.onConfirm(1, "USED"),
      ).rejects.toThrow("x");
    });
    expect(result.current.consumeDialog.item).not.toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("adds one unit to the record's quantity and reports the new total", () => {
    const { action, onDone } = render(item());
    act(() => action("add_one")!.onClick());
    expect(mocks.quantityMutate).toHaveBeenCalledWith(
      { itemId: "item-1", quantity: 1 },
      expect.any(Object),
    );
    lastOptions(mocks.quantityMutate).onSuccess?.({ quantity: "3" });
    expect(toast.success).toHaveBeenCalledWith(
      "Added 1 — 3 in stock",
      expect.any(Object),
    );
    expect(onDone).toHaveBeenCalled();

    lastOptions(mocks.quantityMutate).onError?.(new Error("x"));
    expect(toast.error).toHaveBeenCalledTimes(1);
    // The unit, not the shopping list: this button adds to stock.
    expect(toast.error).toHaveBeenCalledWith("Failed to add the unit");
  });

  it("hands the alert and the edit to the caller", () => {
    const { action, onEdit, onStockAlert } = render(item());
    action("stock_alert")!.onClick();
    expect(onStockAlert).toHaveBeenCalledTimes(1);
    expect(onEdit).not.toHaveBeenCalled();
    action("edit")!.onClick();
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it("hands the move to the caller", () => {
    const { action, onMove } = render(item());
    action("move")!.onClick();
    expect(onMove).toHaveBeenCalled();
  });

  it("opens the delete dialog, deletes with the reason and leaves through onDeleted", async () => {
    mocks.deleteMutateAsync.mockResolvedValue(undefined);
    const onDeleted = vi.fn();
    const { result, action, onDone } = render(item(), { onDeleted });

    act(() => action("discard")!.onClick());
    expect(result.current.deleteDialog.open).toBe(true);

    await act(() => result.current.deleteDialog.onConfirm("DAMAGED", "torn"));

    expect(mocks.deleteMutateAsync).toHaveBeenCalledWith({
      itemId: "item-1",
      reason: "DAMAGED",
      notes: "torn",
    });
    expect(result.current.deleteDialog.open).toBe(false);
    expect(toast.success).toHaveBeenCalledWith("Product deleted");
    expect(onDeleted).toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("keeps the delete dialog open when the delete fails", async () => {
    mocks.deleteMutateAsync.mockRejectedValue(new Error("nope"));
    const { result, action } = render(item());

    act(() => action("discard")!.onClick());
    await act(async () => {
      await expect(
        result.current.deleteDialog.onConfirm("DAMAGED", ""),
      ).rejects.toThrow("nope");
    });

    expect(result.current.deleteDialog.open).toBe(true);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says an asset was disposed, not that a product was deleted", async () => {
    mocks.deleteMutateAsync.mockResolvedValue(undefined);
    const { result, action } = render(
      item({
        category: buildItemCategory({ context_tag: "equipment" }),
      }),
    );

    act(() => action("discard")!.onClick());
    await act(() => result.current.deleteDialog.onConfirm("DAMAGED", ""));

    expect(toast.success).toHaveBeenCalledWith("Asset disposed");
  });

  it("closes the delete dialog on cancel", () => {
    const { result, action } = render(item());
    act(() => action("discard")!.onClick());
    act(() => result.current.deleteDialog.onCancel());
    expect(result.current.deleteDialog.open).toBe(false);
  });

  describe("a record in a system place", () => {
    it("offers no unit the server would refuse, and keeps the way back", () => {
      const { action } = render(item({ quantity: "0" }), {
        inVirtualPlace: true,
      });

      expect(action("add_one")).toBeUndefined();
      expect(action("move")).toBeDefined();
    });

    it("offers bringing a used-up record back to the shelf it left", () => {
      const { action, onDone } = render(
        item({
          quantity: "0",
          metadata: { emptied_from: "shelf-1" },
        }),
        { inVirtualPlace: true },
      );

      const bring = action("bring_back");
      expect(bring).toBeDefined();
      expect(bring?.label).toBe("Bring back");
      act(() => bring!.onClick());

      expect(mocks.moveMutate).toHaveBeenCalledWith(
        { itemId: "item-1", storageLocationId: "shelf-1" },
        expect.any(Object),
      );
      lastOptions(mocks.moveMutate).onSuccess?.({});
      expect(toast.success).toHaveBeenCalledWith(
        "Rice is back in its location",
      );
      expect(onDone).toHaveBeenCalled();
    });

    it("offers the unit on a real shelf, even at zero", () => {
      const { action } = render(item({ quantity: "0" }));

      expect(action("add_one")).toBeDefined();
    });
  });
});
