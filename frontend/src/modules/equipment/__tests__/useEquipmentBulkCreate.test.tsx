import React from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useEquipmentBulkCreate } from "../hooks/useEquipmentBulkCreate";
import { equipmentApi } from "@/modules/equipment/api/equipment";
import { labelsApi } from "@/lib/api/labels";
import { queryKeys } from "@/hooks/queries/keys";
import type { EquipmentFormData } from "@/modules/equipment/pages/AddEquipmentPage";
import type { LabelPool } from "@/types";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/modules/equipment/api/equipment", () => ({
  equipmentApi: { bulkCreateItems: vi.fn() },
}));

vi.mock("@/lib/api/labels", () => ({
  labelsApi: {
    createFromCodes: vi.fn(),
    assignToExistingItem: vi.fn(),
  },
}));

function renderBulkCreate(
  buildMeta: () => Record<string, unknown> = () => ({}),
) {
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const form = {
    name: "Laptop",
    location_id: "loc-1",
    category_id: "",
    purchase_price: "",
  } as unknown as EquipmentFormData;
  const { result } = renderHook(
    () => useEquipmentBulkCreate(form, buildMeta, () => true),
    {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <MemoryRouter>
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        </MemoryRouter>
      ),
    },
  );
  const refreshed = () =>
    invalidate.mock.calls.map((call) => call[0]?.queryKey);
  return { result, refreshed };
}

const entries = [{ serial_number: "SN-1" }, { serial_number: "SN-2" }];

/** A label pool row as the API returns it, without casting a partial mock. */
function label(id: string, shortCode: string): LabelPool {
  return {
    id,
    short_code: shortCode,
    is_assigned: false,
    organization_id: "org-1",
    label_type: "EQUIPMENT",
    created_at: "2026-01-01T00:00:00Z",
    scan_count: 0,
  };
}

/**
 * The overview tiles read the dashboard and the list reads the assets: a batch
 * add owes both, whether or not labels were asked for.
 */
describe("useEquipmentBulkCreate — what a batch add refreshes", () => {
  beforeEach(() => {
    vi.mocked(equipmentApi.bulkCreateItems).mockResolvedValue({
      created: 2,
      failed: 0,
      items: ["i-1", "i-2"],
      errors: [],
    });
    vi.mocked(labelsApi.createFromCodes).mockResolvedValue([
      label("l-1", "SN-1"),
      label("l-2", "SN-2"),
    ]);
  });

  it.each([
    ["without labels", undefined],
    ["with labels", { assignLabels: true }],
  ])("refreshes the overview counts %s", async (_name, options) => {
    const { result, refreshed } = renderBulkCreate();

    await act(() => result.current.handleBulkSubmit(entries, options));

    expect(refreshed()).toContainEqual(queryKeys.equipment.dashboard);
    expect(refreshed()).toContainEqual(queryKeys.equipment.all);
  });
});

/**
 * A batch that failed one row keeps the reader on the form: the refused row
 * stays, the created rows leave, and the labels that were asked for go to the
 * assets that exist.
 */
describe("useEquipmentBulkCreate — a partly refused batch", () => {
  it("names the refused row, keeps it, and labels only the created assets", async () => {
    vi.mocked(equipmentApi.bulkCreateItems).mockResolvedValue({
      created: 2,
      failed: 1,
      items: ["i-1", "i-3"],
      errors: [
        {
          index: 1,
          serial_number: "SN-2",
          error: "Serial number already exists",
          code: "serial_number_exists",
        },
      ],
    });
    vi.mocked(labelsApi.createFromCodes).mockResolvedValue([
      label("l-1", "SN-1"),
      label("l-3", "SN-3"),
    ]);
    vi.mocked(labelsApi.assignToExistingItem).mockResolvedValue(
      label("l-1", "SN-1"),
    );
    const { result } = renderBulkCreate();

    await act(() =>
      result.current.handleBulkSubmit(
        [
          { serial_number: "SN-1" },
          { serial_number: "SN-2" },
          { serial_number: "SN-3" },
        ],
        { assignLabels: true },
      ),
    );

    expect(result.current.bulkFailure).toEqual({
      created: 2,
      failed: 1,
      errors: [
        {
          index: 1,
          serial_number: "SN-2",
          error: "Serial number already exists",
          code: "serial_number_exists",
        },
      ],
      retryEntries: [{ serial_number: "SN-2" }],
      labelsMissing: [],
      labels: {
        labelIds: ["l-1", "l-3"],
        count: 2,
        qrOnly: false,
      },
    });
    expect(labelsApi.createFromCodes).toHaveBeenCalledWith({
      codes: [
        { short_code: "SN-1", description: "Laptop" },
        { short_code: "SN-3", description: "Laptop" },
      ],
      label_type: "EQUIPMENT",
    });
    expect(labelsApi.assignToExistingItem).toHaveBeenCalledWith("SN-1", "i-1");
    expect(labelsApi.assignToExistingItem).toHaveBeenCalledWith("SN-3", "i-3");
    expect(result.current.bulkLabelResult).toBeNull();
  });

  it("names the created assets that got no label when the labels could not be made", async () => {
    vi.mocked(equipmentApi.bulkCreateItems).mockResolvedValue({
      created: 2,
      failed: 0,
      items: ["i-1", "i-2"],
      errors: [],
    });
    vi.mocked(labelsApi.createFromCodes).mockRejectedValue(
      new Error("label pool refused"),
    );
    const { result } = renderBulkCreate();

    await act(() =>
      result.current.handleBulkSubmit(entries, { assignLabels: true }),
    );

    expect(result.current.bulkFailure).toEqual({
      created: 2,
      failed: 0,
      errors: [],
      retryEntries: [],
      labelsMissing: ["SN-1", "SN-2"],
      labels: null,
    });
    expect(result.current.bulkLabelResult).toBeNull();
  });

  it("does not send one shared inventory number for every unit", async () => {
    vi.mocked(equipmentApi.bulkCreateItems).mockResolvedValue({
      created: 2,
      failed: 0,
      items: ["i-1", "i-2"],
      errors: [],
    });
    const { result } = renderBulkCreate(() => ({
      asset_tag: "INV-SHARED",
      manufacturer: "Dell",
    }));

    await act(() => result.current.handleBulkSubmit(entries));

    const payload = vi.mocked(equipmentApi.bulkCreateItems).mock.calls[0][0];
    expect(payload.metadata?.equipment).toEqual({ manufacturer: "Dell" });
  });
});
