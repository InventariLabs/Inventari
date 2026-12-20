import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useEquipmentForm } from "../hooks/useEquipmentForm";
import { itemsApi } from "@/lib/api/items";
import { categoriesApi } from "@/lib/api/categories";
import { buildCategory } from "@/test/factories/category";
import { buildItem } from "@/test/factories/item";

vi.mock("@/lib/api/items", () => ({
  itemsApi: { getById: vi.fn(), update: vi.fn() },
}));
vi.mock("@/lib/api/categories", () => ({
  categoriesApi: { getAll: vi.fn() },
}));
vi.mock("@/modules/equipment/api/equipment", () => ({
  equipmentApi: { getItemAssignmentHistory: vi.fn().mockResolvedValue([]) },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const field = (key: string) => ({ key, type: "text", label: key });

const categories = [
  buildCategory({ id: "laptop", field_definitions: [field("ram_gb")] }),
  // Declares neither the serial nor the inventory number.
  buildCategory({ id: "tool", field_definitions: [field("voltage")] }),
];

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

async function openAsset() {
  const view = renderHook(() => useEquipmentForm("item-1", {}), { wrapper });
  await waitFor(() => expect(view.result.current.form.name).toBe("Latitude"));
  await waitFor(() => expect(categoriesApi.getAll).toHaveBeenCalled());
  return view;
}

async function save(view: Awaited<ReturnType<typeof openAsset>>) {
  await act(() =>
    view.result.current.handleSubmit({
      preventDefault: () => {},
    } as React.FormEvent),
  );
  return vi.mocked(itemsApi.update).mock.calls[0][1];
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(categoriesApi.getAll).mockResolvedValue(categories);
  vi.mocked(itemsApi.update).mockResolvedValue(buildItem({ id: "item-1" }));
  vi.mocked(itemsApi.getById).mockResolvedValue(
    buildItem({
      id: "item-1",
      name: "Latitude",
      brand: "Lenovo",
      category_id: "laptop",
      location_id: "loc-1",
      serial_number: "SN-1",
      metadata: { equipment: { asset_tag: "TAG-7", ram_gb: "16" } },
    }),
  );
});

describe("useEquipmentForm, the facts about the unit", () => {
  it("keeps them when the category is corrected", async () => {
    const view = await openAsset();

    await waitFor(() => {
      act(() => view.result.current.set("category_id", "tool"));
      expect(view.result.current.form.dynamic).toEqual({
        serial_number: "SN-1",
        asset_tag: "TAG-7",
        manufacturer: "Lenovo",
      });
    });
    const sent = await save(view);
    expect(sent.serial_number).toBe("SN-1");
    expect(sent.metadata).toEqual({
      equipment: { asset_tag: "TAG-7", manufacturer: "Lenovo" },
    });
  });

  it("offers the brand as the manufacturer the card shows", async () => {
    const view = await openAsset();

    expect(view.result.current.form.dynamic.manufacturer).toBe("Lenovo");
  });

  it.each([
    ["Dell", "Dell"],
    ["", null],
  ])("saves the manufacturer %j as the brand too", async (typed, brand) => {
    const view = await openAsset();

    act(() => view.result.current.setDynamic("manufacturer", typed));

    expect((await save(view)).brand).toBe(brand);
  });
});
