import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  type MockInstance,
} from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import i18next from "i18next";
import { toast } from "sonner";
import { MemoryRouter } from "react-router-dom";
import { AxiosError, type AxiosResponse } from "axios";
import { withLanguage } from "@/test/mocks/i18n";
import { ReadableError } from "@/lib/errors";
import { buildItem } from "@/test/factories/item";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  consumeMutate: vi.fn(),
  discardMutate: vi.fn(),
  deleteMutateAsync: vi.fn(),
  deleteItemsMutateAsync: vi.fn(),
  quantityMutateAsync: vi.fn(),
  moveMutate: vi.fn(),
  consumeOptions: null as {
    onSuccess: (item: unknown) => void;
    onError: (error: unknown) => void;
  } | null,
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return { ...actual, useNavigate: () => mocks.navigate };
});

vi.mock("./useItemMutations", () => ({
  useConsumeItem: () => ({
    mutate: (
      vars: unknown,
      options: {
        onSuccess: (item: unknown) => void;
        onError: (e: unknown) => void;
      },
    ) => {
      mocks.consumeMutate(vars);
      mocks.consumeOptions = options;
    },
    mutateAsync: vi.fn(),
    isPending: false,
    variables: null,
  }),
  useDeleteItem: () => ({
    mutate: vi.fn(),
    mutateAsync: mocks.deleteMutateAsync,
    isPending: false,
    variables: null,
  }),
  useDeleteItems: () => ({
    mutateAsync: mocks.deleteItemsMutateAsync,
    isPending: false,
  }),
  useDiscardItem: () => ({
    mutate: mocks.discardMutate,
    mutateAsync: vi.fn(),
    isPending: false,
    variables: null,
  }),
  useUpdateItem: () => ({ mutateAsync: vi.fn() }),
  useAddItemQuantity: () => ({
    mutate: vi.fn(),
    mutateAsync: mocks.quantityMutateAsync,
    isPending: false,
    variables: null,
  }),
  useMoveItem: () => ({
    mutate: mocks.moveMutate,
    isPending: false,
    variables: null,
  }),
}));

import { useItemsPageActions } from "./useItemsPageActions";

type ToastOptions = {
  description?: string;
  action?: { label: string; onClick: () => void };
  cancel?: { label: string; onClick: () => void };
};

function renderActions(
  over: Partial<Parameters<typeof useItemsPageActions>[0]> = {},
) {
  return renderHook(
    () =>
      useItemsPageActions({
        items: [],
        storageFilter: "",
        exportParams: {},
        setConsumeDialogItem: vi.fn(),
        setDeleteReasonItem: vi.fn(),
        ...over,
      }),
    {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <MemoryRouter>{children}</MemoryRouter>
      ),
    },
  );
}

describe("useItemsPageActions — the used-up toast leads back to the record", () => {
  let toastSuccess: MockInstance;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.consumeOptions = null;
    toastSuccess = vi.spyOn(toast, "success").mockImplementation(() => "");
  });

  it("says the record left the list and opens it, when the last unit went", () => {
    const { result } = renderActions();
    result.current.consumeMutation.mutate("item-9");

    mocks.consumeOptions?.onSuccess({
      id: "item-9",
      quantity: 0,
      is_deleted: false,
    });

    expect(toastSuccess).toHaveBeenCalledTimes(1);
    const [message, options] = toastSuccess.mock.calls[0] as unknown as [
      string,
      ToastOptions | undefined,
    ];
    expect(message).toBe("Product has been used up");
    expect(options?.description).toBe("The record left the products list.");
    expect(options?.action?.label).toBe("Undo");
    expect(options?.cancel?.label).toBe("Open record");
    options?.cancel?.onClick();
    expect(mocks.navigate).toHaveBeenCalledWith("/inventory/items/item-9");
  });

  it("adds the removed amount back from the undo action", async () => {
    mocks.quantityMutateAsync.mockResolvedValue({
      id: "item-9",
      quantity: "5",
      uom: { symbol: "pcs", rounding: "1" },
      is_deleted: false,
    });
    const { result } = renderActions();
    result.current.consumeMutation.mutate("item-9", 2);

    mocks.consumeOptions?.onSuccess({
      id: "item-9",
      quantity: 3,
      uom: { symbol: "pcs" },
      is_deleted: false,
    });

    const [, options] = toastSuccess.mock.calls[0] as unknown as [
      string,
      ToastOptions | undefined,
    ];
    expect(options?.action?.label).toBe("Undo");
    options?.action?.onClick();

    await waitFor(() =>
      expect(mocks.quantityMutateAsync).toHaveBeenCalledWith({
        itemId: "item-9",
        quantity: 2,
      }),
    );
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenLastCalledWith(
        "Removal undone — 5 pcs. in stock",
      ),
    );
  });

  it("keeps the plain confirmation for a record that still has stock", () => {
    const { result } = renderActions();
    result.current.consumeMutation.mutate("item-9");

    mocks.consumeOptions?.onSuccess({
      id: "item-9",
      quantity: 4,
      uom: { symbol: "pcs" },
      is_deleted: false,
    });

    expect(toastSuccess).toHaveBeenCalledTimes(1);
    const [message, options] = toastSuccess.mock.calls[0] as unknown as [
      string,
      ToastOptions | undefined,
    ];
    // One catalogue key, not a sentence glued from parts: a glued English word
    // and a raw symbol would leave a translated message half in English.
    expect(String(message)).toBe(
      i18next.t("items:quickActions.consumedSuccessRemaining", {
        removed: "1 pcs.",
        remaining: "4 pcs.",
      }),
    );
    expect(options?.description).toBeUndefined();
    expect(options?.action?.label).toBe("Undo");
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("confirms the amount that was removed, not a single unit", () => {
    const { result } = renderActions();
    result.current.consumeMutation.mutate("item-9", 5);

    mocks.consumeOptions?.onSuccess({
      id: "item-9",
      quantity: 20,
      uom: { symbol: "pcs" },
      is_deleted: false,
    });

    const [message] = toastSuccess.mock.calls[0] as unknown as [string];
    expect(String(message)).toContain("Removed 5 pcs.");
    expect(String(message)).toContain("20 pcs. left");
    expect(String(message)).not.toContain("1 unit");
  });

  it("names the unit the way the interface names it", async () => {
    await withLanguage("pl", () => {
      const { result } = renderActions();
      result.current.consumeMutation.mutate("item-9");

      mocks.consumeOptions?.onSuccess({
        id: "item-9",
        quantity: 8,
        uom: { symbol: "pcs" },
        is_deleted: false,
      });

      const [message] = toastSuccess.mock.calls[0] as unknown as [string];
      // "szt.", not "pcs": the reader of the Polish interface is told what
      // is left in the unit the rest of the list uses.
      expect(String(message)).toContain("8 szt.");
      expect(String(message)).not.toContain("pcs");
    });
  });

  it("does not navigate for a record the consume actually deleted", () => {
    // is_deleted is the archive path, not the consumed shelf — the detail
    // route would answer for a record that is no longer there.
    const { result } = renderActions();
    result.current.consumeMutation.mutate("item-9");

    mocks.consumeOptions?.onSuccess({
      id: "item-9",
      quantity: 0,
      is_deleted: true,
    });

    expect(toastSuccess).toHaveBeenCalledTimes(1);
    const [, options] = toastSuccess.mock.calls[0] as unknown as [
      string,
      ToastOptions | undefined,
    ];
    expect(options?.action).toBeUndefined();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});

describe("useItemsPageActions — a swipe books the exit, a bulk delete asks once", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("books a swipe answered 'consumed' as a use of the whole quantity", () => {
    const { result } = renderActions();

    result.current.handleSwipeExit("item-1", 3, "USED");

    expect(mocks.consumeMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        itemId: "item-1",
        quantity: 3,
        reason: "USED",
      }),
    );
    expect(mocks.discardMutate).not.toHaveBeenCalled();
    expect(mocks.deleteMutateAsync).not.toHaveBeenCalled();
  });

  it("books a swipe answered 'thrown away' as a disposal", () => {
    const { result } = renderActions();

    result.current.handleSwipeExit("item-1", 0.75, "DISPOSED");

    expect(mocks.discardMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        itemId: "item-1",
        quantity: 0.75,
        reason: "DISPOSED",
      }),
      expect.anything(),
    );
    expect(mocks.consumeMutate).not.toHaveBeenCalled();
    expect(mocks.deleteMutateAsync).not.toHaveBeenCalled();
  });

  it("hands a selection to the reason dialog instead of deleting it", () => {
    const { result } = renderActions();

    act(() => {
      result.current.handleBulkDelete(["item-1", "item-2"]);
    });

    expect(result.current.bulkDelete.ids).toEqual(["item-1", "item-2"]);
    expect(mocks.deleteMutateAsync).not.toHaveBeenCalled();
  });

  it("opens nothing for an empty selection", () => {
    const { result } = renderActions();

    act(() => {
      result.current.handleBulkDelete([]);
    });

    expect(result.current.bulkDelete.ids).toBeNull();
  });

  it("deletes every row of the batch with the one reason it was given", async () => {
    const toastSuccess = vi
      .spyOn(toast, "success")
      .mockImplementation(() => "");
    mocks.deleteItemsMutateAsync.mockResolvedValueOnce({
      deletedIds: ["item-1", "item-2"],
      failures: [],
    });
    const onDeleted = vi.fn();
    const { result } = renderActions();
    act(() => {
      result.current.handleBulkDelete(["item-1", "item-2"], onDeleted);
    });

    await act(async () => {
      await result.current.bulkDelete.mutateAsync("EXPIRED", "");
    });

    expect(mocks.deleteItemsMutateAsync).toHaveBeenCalledWith({
      itemIds: ["item-1", "item-2"],
      reason: "EXPIRED",
      notes: undefined,
    });
    // A bulk delete names the count, not one product's word for a whole selection.
    expect(toastSuccess).toHaveBeenCalledWith("2 products deleted");
    expect(onDeleted).toHaveBeenCalledWith(["item-1", "item-2"]);
    expect(result.current.bulkDelete.ids).toBeNull();
  });

  it("names the rows a partly refused batch left behind and keeps them selected", async () => {
    const toastWarning = vi
      .spyOn(toast, "warning")
      .mockImplementation(() => "");
    mocks.deleteItemsMutateAsync.mockResolvedValueOnce({
      deletedIds: ["item-1", "item-3"],
      failures: [
        {
          itemId: "item-2",
          error: new AxiosError(
            "conflict",
            "ERR_BAD_REQUEST",
            undefined,
            undefined,
            {
              status: 409,
              data: { detail: "Product is locked" },
            } as AxiosResponse,
          ),
        },
      ],
    });
    const onDeleted = vi.fn();
    const { result } = renderActions({
      items: [
        buildItem({ id: "item-1", name: "Flour" }),
        buildItem({ id: "item-2", name: "Sugar" }),
        buildItem({ id: "item-3", name: "Salt" }),
      ],
    });
    act(() => {
      result.current.handleBulkDelete(
        ["item-1", "item-2", "item-3"],
        onDeleted,
      );
    });

    await act(async () => {
      await result.current.bulkDelete.mutateAsync("EXPIRED", "");
    });

    // The count says what went; the refused row is named with the server's
    // own reason, and only the rows that went leave the selection.
    expect(toastWarning).toHaveBeenCalledWith(
      "2 products deleted, 1 product refused",
      { description: "Sugar — Product is locked" },
    );
    expect(onDeleted).toHaveBeenCalledWith(["item-1", "item-3"]);
    expect(result.current.bulkDelete.ids).toBeNull();
  });

  it("hands a wholly refused bulk delete back to the dialog that asked", async () => {
    const refusal = new Error("Network Error");
    mocks.deleteItemsMutateAsync.mockResolvedValueOnce({
      deletedIds: [],
      failures: [{ itemId: "item-1", error: refusal }],
    });
    const toastSuccess = vi
      .spyOn(toast, "success")
      .mockImplementation(() => "");
    const toastWarning = vi
      .spyOn(toast, "warning")
      .mockImplementation(() => "");
    const { result } = renderActions({
      items: [buildItem({ id: "item-1", name: "Flour" })],
    });
    act(() => {
      result.current.handleBulkDelete(["item-1"]);
    });

    const attempt = result.current.bulkDelete.mutateAsync("LOST", "note");
    await expect(attempt).rejects.toBeInstanceOf(ReadableError);
    await expect(attempt).rejects.toThrow(
      "Flour — Could not delete the product",
    );
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastWarning).not.toHaveBeenCalled();
    expect(result.current.bulkDelete.ids).toEqual(["item-1"]);
  });

  it("still names a refused row after the list stops showing it", async () => {
    const refusal = new AxiosError(
      "already gone",
      "ERR_BAD_REQUEST",
      undefined,
      undefined,
      {
        status: 400,
        data: { detail: "Item is already deleted" },
      } as AxiosResponse,
    );
    mocks.deleteItemsMutateAsync.mockResolvedValueOnce({
      deletedIds: [],
      failures: [{ itemId: "item-2", error: refusal }],
    });
    const { result, rerender } = renderHook(
      ({ items }: { items: ReturnType<typeof buildItem>[] }) =>
        useItemsPageActions({
          items,
          storageFilter: "",
          exportParams: {},
          setConsumeDialogItem: vi.fn(),
          setDeleteReasonItem: vi.fn(),
        }),
      {
        initialProps: {
          items: [
            buildItem({ id: "item-1", name: "Flour" }),
            buildItem({ id: "item-2", name: "Sugar" }),
          ],
        },
        wrapper: ({ children }: { children: React.ReactNode }) => (
          <MemoryRouter>{children}</MemoryRouter>
        ),
      },
    );

    // The list has shown Sugar; the refresh drops it because another tab
    // deleted it, while its id is still selected for the retry.
    rerender({ items: [buildItem({ id: "item-1", name: "Flour" })] });
    act(() => {
      result.current.handleBulkDelete(["item-2"]);
    });

    const attempt = result.current.bulkDelete.mutateAsync("LOST", "note");
    await expect(attempt).rejects.toBeInstanceOf(ReadableError);
    await expect(attempt).rejects.toThrow("Sugar — Item is already deleted");
  });
});
