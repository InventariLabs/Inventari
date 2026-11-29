import { renderHook, act, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { QueryWrapper } from "@/test/queryWrapper";
import { keepsUntil } from "@/module-sdk";
import { useItemForm } from "./useItemForm";

// react-i18next and formMemoryStore are already mocked globally in src/test/setup.ts.

vi.mock("sonner", () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/modules/shared/hooks/useShowInventoryValue", () => ({
  useShowInventoryValue: () => true,
}));

/** The catalogue's answer for a product whose card says how long it keeps. */
function catalogueKeeps(name: string, sealed: number | null, frozen: number) {
  server.use(
    http.get("/api/v1/items/product-templates/lookup", ({ request }) => {
      const asked = new URL(request.url).searchParams.get("name");
      if (asked !== name) return HttpResponse.json(null);
      return HttpResponse.json({
        product_template_id: `tpl-${name}`,
        name,
        brand: null,
        barcode: null,
        sku: null,
        uom_id: "3",
        uom_symbol: "pcs",
        uom_name: "Piece",
        image_url: null,
        description: null,
        weight_value: null,
        shelf_life_days: sealed,
        frozen_shelf_life_days: frozen,
        source: "local",
      });
    }),
  );
}

function renderItemForm(props: Parameters<typeof useItemForm>[0]) {
  return renderHook(() => useItemForm(props), { wrapper: QueryWrapper });
}

describe("useItemForm — the dates a product's card proposes", () => {
  it("dates a new record of a known product from its sealed days", async () => {
    catalogueKeeps("Yoghurt", 21, 60);
    const { result } = renderItemForm({ onSubmit: vi.fn() });

    act(() => result.current.handleInputChange("name", "Yoghurt"));

    await waitFor(() =>
      expect(result.current.formData.expiry_date).toBe(keepsUntil(21)),
    );
  });

  it("keeps a date the reader typed before the product was matched", async () => {
    catalogueKeeps("Yoghurt", 21, 60);
    const { result } = renderItemForm({ onSubmit: vi.fn() });

    const typed = keepsUntil(100);
    act(() => result.current.handleInputChange("expiry_date", typed));
    act(() => result.current.handleInputChange("name", "Yoghurt"));

    await waitFor(() =>
      expect(result.current.templateUnit?.productName).toBe("Yoghurt"),
    );
    expect(result.current.formData.expiry_date).toBe(typed);
  });

  it("proposes nothing when the card names no sealed days", async () => {
    catalogueKeeps("Salt", null, 60);
    const { result } = renderItemForm({ onSubmit: vi.fn() });

    act(() => result.current.handleInputChange("name", "Salt"));

    await waitFor(() =>
      expect(result.current.templateUnit?.productName).toBe("Salt"),
    );
    expect(result.current.formData.expiry_date).toBe("");
  });

  it("dates a record frozen on the edit form from the card's frozen days", () => {
    const frozenOn = keepsUntil(1);
    const { result } = renderItemForm({
      form: "item_edit",
      initialData: {
        name: "Mince",
        quantity: "1",
        location_id: "loc-1",
        expiry_date: keepsUntil(2),
        template: { frozen_shelf_life_days: 90 },
      },
      onSubmit: vi.fn(),
    });

    act(() => result.current.handleInputChange("freeze_date", frozenOn));

    expect(result.current.formData.freeze_date).toBe(frozenOn);
    expect(result.current.formData.expiry_date).toBe(keepsUntil(90, frozenOn));
  });
});
