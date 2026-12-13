import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { itemsApi } from "@/lib/api/items";
import { buildItem } from "@/test/factories/item";
import { useAddOneUnit } from "./useAddOneUnit";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/api/items", () => ({
  itemsApi: { addQuantity: vi.fn(), getById: vi.fn(), update: vi.fn() },
}));

const flour = (quantity: string, version = 4) =>
  buildItem({
    id: "item-1",
    quantity,
    version,
    uom: {
      id: "uom-kg",
      symbol: "kg",
      name: "Kilogram",
      category_name: "Weight",
      rounding: "0.001",
    },
  });

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);

/** Adds one, and answers with the toast that offers to take it back. */
async function addOne(onAdded = vi.fn()) {
  const { result } = renderHook(() => useAddOneUnit(), { wrapper });
  act(() => result.current.addOne("item-1", onAdded));
  await waitFor(() => expect(toast.success).toHaveBeenCalled());
  const [message, options] = vi.mocked(toast.success).mock.calls[0];
  const action = options?.action as { label: string; onClick: () => void };
  return { message, action, onAdded };
}

describe("useAddOneUnit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(itemsApi.addQuantity).mockResolvedValue(flour("3.5"));
  });

  it("names what was added and what is there now", async () => {
    const { message, action, onAdded } = await addOne();

    expect(message).toBe("Added 1 kg — 3.5 kg in stock");
    expect(action.label).toBe("Undo");
    expect(onAdded).toHaveBeenCalled();
  });

  it("takes the unit back as a correction of the record read now", async () => {
    // Somebody took half a kilo after the press.
    vi.mocked(itemsApi.getById).mockResolvedValue(flour("3", 7));
    vi.mocked(itemsApi.update).mockResolvedValue(flour("2", 8));
    const { action } = await addOne();

    act(() => action.onClick());

    await waitFor(() =>
      expect(toast.success).toHaveBeenLastCalledWith(
        "Addition undone — 2 kg in stock",
      ),
    );
    expect(itemsApi.update).toHaveBeenCalledWith("item-1", { quantity: 2 }, 7);
  });

  it("changes nothing when less than the added unit is left", async () => {
    vi.mocked(itemsApi.getById).mockResolvedValue(flour("0.4"));
    const { action } = await addOne();

    act(() => action.onClick());

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Could not undo the addition"),
    );
    expect(itemsApi.update).not.toHaveBeenCalled();
  });

  it("says so when the correction is refused", async () => {
    vi.mocked(itemsApi.getById).mockResolvedValue(flour("3"));
    vi.mocked(itemsApi.update).mockRejectedValue(new Error("refused"));
    const { action } = await addOne();

    act(() => action.onClick());

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  });
});
