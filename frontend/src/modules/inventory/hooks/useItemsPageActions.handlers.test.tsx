import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { toast } from "sonner";
import { MemoryRouter } from "react-router-dom";

type MutateOptions = {
  onSuccess?: (result: unknown) => void;
  onError?: (error: unknown) => void;
};

const mocks = vi.hoisted(() => ({
  deleteMutateAsync: vi.fn(),
  consumeMutate: vi.fn(),
  consumeMutateAsync: vi.fn(),
  discardMutate: vi.fn(),
  discardMutateAsync: vi.fn(),
  quantityMutate: vi.fn(),
  quantityMutateAsync: vi.fn(),
  moveMutate: vi.fn(),
  exportXlsx: vi.fn(),
  downloadBlob: vi.fn(),
}));

vi.mock("./useItemMutations", () => ({
  useDeleteItem: () => ({
    mutate: vi.fn(),
    mutateAsync: mocks.deleteMutateAsync,
    isPending: false,
    variables: undefined,
  }),
  useDeleteItems: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useConsumeItem: () => ({
    mutate: mocks.consumeMutate,
    mutateAsync: mocks.consumeMutateAsync,
    isPending: false,
    variables: undefined,
  }),
  useDiscardItem: () => ({
    mutate: mocks.discardMutate,
    mutateAsync: mocks.discardMutateAsync,
    isPending: false,
    variables: undefined,
  }),
  useUpdateItem: () => ({ mutateAsync: vi.fn() }),
  useAddItemQuantity: () => ({
    mutate: mocks.quantityMutate,
    mutateAsync: mocks.quantityMutateAsync,
    isPending: false,
    variables: undefined,
  }),
  useMoveItem: () => ({
    mutate: mocks.moveMutate,
    isPending: false,
    variables: undefined,
  }),
}));

vi.mock("@/lib/api/items", () => ({
  itemsApi: { exportXlsx: mocks.exportXlsx },
}));

vi.mock("@/utils/helpers", async () => {
  const actual =
    await vi.importActual<typeof import("@/utils/helpers")>("@/utils/helpers");
  return { ...actual, downloadBlob: mocks.downloadBlob };
});

import { useItemsPageActions } from "./useItemsPageActions";
import { buildItem } from "@/test/factories/item";

const flour = buildItem({ id: "item-1", name: "Flour", quantity: "2" });

function renderActions(
  over: Partial<Parameters<typeof useItemsPageActions>[0]> = {},
) {
  const setConsumeDialogItem = vi.fn();
  const setDeleteReasonItem = vi.fn();
  const view = renderHook(
    () =>
      useItemsPageActions({
        items: [flour],
        storageFilter: "",
        exportParams: { search: "fl" },
        setConsumeDialogItem,
        setDeleteReasonItem,
        ...over,
      }),
    {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <MemoryRouter>{children}</MemoryRouter>
      ),
    },
  );
  return { ...view, setConsumeDialogItem, setDeleteReasonItem };
}

function lastOptions(mock: ReturnType<typeof vi.fn>): MutateOptions {
  return mock.mock.calls.at(-1)?.[1] as MutateOptions;
}

/**
 * The page's row handlers: a consume or delete that opens the wrong dialog
 * (or none), "+1" sending the old quantity, a failed remove with no message,
 * or an export that never downloads or names the file after the wrong
 * location — each is a click that looks dead or lies to the reader.
 */
describe("useItemsPageActions — row handlers, failures and the export", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(toast, "success").mockImplementation(() => "");
    vi.spyOn(toast, "error").mockImplementation(() => "");
    vi.spyOn(toast, "loading").mockImplementation(() => "");
  });

  it("opens the consume and delete dialogs on the row's own item, and ignores an unknown id", () => {
    const { result, setConsumeDialogItem, setDeleteReasonItem } =
      renderActions();

    result.current.handleConsume("item-1");
    result.current.handleDelete("item-1");
    result.current.handleConsume("missing");
    result.current.handleDelete("missing");

    expect(setConsumeDialogItem).toHaveBeenCalledTimes(1);
    expect(setConsumeDialogItem).toHaveBeenCalledWith(flour);
    expect(setDeleteReasonItem).toHaveBeenCalledTimes(1);
    expect(setDeleteReasonItem).toHaveBeenCalledWith(flour);
  });

  it("toasts the delete only once it succeeded", async () => {
    const { result } = renderActions();
    mocks.deleteMutateAsync.mockRejectedValueOnce(new Error("x"));
    await expect(
      result.current.deleteMutation.mutateAsync("item-1", "DAMAGED", "dropped"),
    ).rejects.toThrow("x");
    expect(toast.success).not.toHaveBeenCalled();

    mocks.deleteMutateAsync.mockResolvedValueOnce(undefined);
    await act(() =>
      result.current.deleteMutation.mutateAsync("item-1", "DAMAGED", "dropped"),
    );

    expect(mocks.deleteMutateAsync).toHaveBeenLastCalledWith({
      itemId: "item-1",
      reason: "DAMAGED",
      notes: "dropped",
    });
    expect(toast.success).toHaveBeenCalledWith("Product deleted");
  });

  it("names a failed consume and a failed discard differently", () => {
    const { result } = renderActions();

    result.current.consumeMutation.mutate("item-1", 1, "USED");
    lastOptions(mocks.consumeMutate).onError?.(new Error("x"));
    expect(toast.error).toHaveBeenLastCalledWith("Failed to remove the unit");

    result.current.consumeMutation.mutate("item-1", 1, "EXPIRED");
    expect(mocks.discardMutate).toHaveBeenCalledWith(
      { itemId: "item-1", quantity: 1, reason: "EXPIRED", notes: undefined },
      expect.any(Object),
    );
    lastOptions(mocks.discardMutate).onError?.(new Error("x"));
    expect(toast.error).toHaveBeenLastCalledWith("Failed to remove from stock");
  });

  it("awaits the consume and reports what is left", async () => {
    mocks.consumeMutateAsync.mockResolvedValue({
      id: "item-1",
      quantity: "1",
      is_deleted: false,
    });
    const { result } = renderActions();

    await act(() => result.current.consumeMutation.mutateAsync("item-1"));

    expect(mocks.consumeMutateAsync).toHaveBeenCalledWith({
      itemId: "item-1",
      quantity: 1,
      reason: "USED",
      notes: undefined,
    });
    expect(toast.success).toHaveBeenCalledWith("Removed 1 — 1 left", {
      action: expect.objectContaining({ label: "Undo" }),
    });
  });

  it("awaits a consume of the last unit with the way back to the record", async () => {
    mocks.consumeMutateAsync.mockResolvedValue({
      id: "item-1",
      quantity: "0",
      is_deleted: false,
    });
    const { result } = renderActions();

    await act(() => result.current.consumeMutation.mutateAsync("item-1"));

    const [, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [
      string,
      {
        action?: { label: string };
        cancel?: { label: string; onClick: () => void };
      },
    ];
    expect(options?.action?.label).toBe("Undo");
    expect(options?.cancel?.label).toBe("Open record");
  });

  it("adds one unit to the row's record, as a step", () => {
    const { result } = renderActions();

    result.current.handleAddOne("item-1");
    result.current.handleAddOne("missing");

    expect(mocks.quantityMutate).toHaveBeenCalledTimes(1);
    expect(mocks.quantityMutate).toHaveBeenCalledWith(
      { itemId: "item-1", quantity: 1 },
      expect.any(Object),
    );
    lastOptions(mocks.quantityMutate).onSuccess?.({ quantity: "3" });
    expect(toast.success).toHaveBeenCalledWith(
      "Added 1 — 3 in stock",
      expect.any(Object),
    );
  });

  it("exports the list's own rows into a file named after the filtered location", async () => {
    const blob = new Blob(["x"]);
    // A long sheet is prepared by a job, which reports how far it has got.
    mocks.exportXlsx.mockImplementation(
      async (
        _params: unknown,
        onProgress?: (p: { percent: number }) => void,
      ) => {
        onProgress?.({ percent: 40 });
        return blob;
      },
    );
    const { result } = renderActions({
      storageFilter: "loc-1",
      storages: [{ id: "loc-1", name: "Dry Pantry" }] as unknown as Parameters<
        typeof useItemsPageActions
      >[0]["storages"],
    });

    await act(() => result.current.handleExport());

    expect(mocks.exportXlsx).toHaveBeenCalledWith(
      { search: "fl" },
      expect.any(Function),
    );
    expect(toast.loading).toHaveBeenLastCalledWith(
      "Preparing the export: 40%. The file downloads when it is ready.",
      { id: "items-export" },
    );
    const [sentBlob, filename] = mocks.downloadBlob.mock.calls[0] as [
      Blob,
      string,
    ];
    expect(sentBlob).toBe(blob);
    expect(filename).toMatch(/^inventory_dry_pantry_.+\.xlsx$/);
    expect(toast.success).toHaveBeenCalledWith("Export complete", {
      id: "items-export",
    });
  });

  it("starts no second export while one is being prepared, and the next one after it ends", async () => {
    let finish: (blob: Blob) => void = () => {};
    mocks.exportXlsx.mockImplementation(
      () => new Promise<Blob>((resolve) => (finish = resolve)),
    );
    // Two mounts: leaving the page and coming back keeps the export running.
    const first = renderActions();
    const pending = first.result.current.handleExport();
    first.unmount();
    const { result } = renderActions();

    // Not awaited: a second export that did start would never settle.
    await act(async () => {
      void result.current.handleExport();
    });

    expect(mocks.exportXlsx).toHaveBeenCalledTimes(1);
    expect(mocks.downloadBlob).not.toHaveBeenCalled();

    await act(async () => {
      finish(new Blob(["x"]));
      await pending;
    });
    mocks.exportXlsx.mockResolvedValue(new Blob(["y"]));
    await act(() => result.current.handleExport());

    expect(mocks.exportXlsx).toHaveBeenCalledTimes(2);
    expect(mocks.downloadBlob).toHaveBeenCalledTimes(2);
  });

  it("reports a failed export instead of downloading", async () => {
    mocks.exportXlsx.mockRejectedValue(new Error("boom"));
    const { result } = renderActions();

    await act(() => result.current.handleExport());

    expect(mocks.downloadBlob).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.any(String), {
      id: "items-export",
    });
  });
});
