import { startTransition } from "react";
import { renderHook, act, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useIsFetching } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { QueryWrapper } from "@/test/queryWrapper";
import { useItemForm } from "./useItemForm";

// react-i18next and formMemoryStore are already mocked globally in src/test/setup.ts.

// UoM ids as served by the MSW handler for /api/v1/uoms/categories:
// "1" gram (Weight), "2" kilogram (Weight), "3" piece (Count).
const GRAM = "1";
const KILOGRAM = "2";
const PIECE = "3";

vi.mock("sonner", () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

// The form reads the "Show inventory value" switch through the stats
// module's query; this file renders without that module's providers.
vi.mock("@/modules/shared/hooks/useShowInventoryValue", () => ({
  useShowInventoryValue: () => true,
}));

/** Weight, volume and pieces under the names the seeded units carry. */
const LITRE = "4";
function seededUnits() {
  const category = (id: string, name: string, uoms: [string, string][]) => ({
    id,
    name,
    uoms: uoms.map(([uomId, symbol]) => ({
      id: uomId,
      category_id: id,
      name: symbol,
      symbol,
      factor: uomId === KILOGRAM ? 1000 : 1,
      rounding: "0.001",
    })),
  });
  server.use(
    http.get("/api/v1/uoms/categories", () =>
      HttpResponse.json(
        onePage([
          category("w", "Weight", [
            [GRAM, "g"],
            [KILOGRAM, "kg"],
          ]),
          category("p", "Unit", [[PIECE, "pcs"]]),
          category("v", "Volume", [[LITRE, "l"]]),
        ]),
      ),
    ),
  );
}

/** The catalogue's answer for a product the organization already keeps. */
function catalogueKnows(
  unitId: string,
  symbol: string,
  bridged: string[] = [],
) {
  server.use(
    http.get("/api/v1/items/product-templates/lookup", ({ request }) => {
      const url = new URL(request.url);
      return HttpResponse.json({
        product_template_id: "tpl-1",
        name: url.searchParams.get("name") ?? "Rye flour",
        brand: null,
        barcode: url.searchParams.get("barcode"),
        sku: "RYE-1",
        uom_id: unitId,
        uom_symbol: symbol,
        uom_name: symbol === "kg" ? "Kilogram" : symbol,
        bridged_uom_category_ids: bridged,
        image_url: null,
        description: null,
        weight_value: null,
        source: "local",
      });
    }),
  );
}

function renderItemForm(props: Parameters<typeof useItemForm>[0]) {
  return renderHook(() => useItemForm(props), { wrapper: QueryWrapper });
}

/**
 * Types a product the catalogue knows and waits for the hint to arrive and
 * for the form to adopt its unit: the unit is set by a later effect than the
 * one that publishes the hint, so waiting on the hint alone can resolve
 * between the two renders.
 */
async function typeMatchedProduct(
  result: { current: ReturnType<typeof useItemForm> },
  name = "Rye flour",
) {
  act(() => {
    result.current.handleInputChange("name", name);
  });
  await waitFor(() => {
    expect(result.current.templateUnit?.uomSymbol).toBe("kg");
    expect(result.current.formData.uom_id).toBe(KILOGRAM);
  });
}

describe("useItemForm — the unit the catalogue counts the product in", () => {
  beforeEach(() => {
    // MSW clears the per-test `server.use` overrides between tests; nothing
    // here restores the spies, or the `onSubmit` the assertions read would be
    // a plain function by the time they run.
  });

  it("pre-selects the template's unit and says where it comes from", async () => {
    catalogueKnows(KILOGRAM, "kg");
    const { result } = renderItemForm({ onSubmit: vi.fn() });

    await typeMatchedProduct(result);

    expect(result.current.formData.uom_id).toBe(KILOGRAM);
    expect(result.current.templateUnit).toEqual({
      productName: "Rye flour",
      uomSymbol: "kg",
      uomName: "Kilogram",
    });
  });

  it("asks the same question the save will ask, and no request leaves while it waits", async () => {
    catalogueKnows(KILOGRAM, "kg");
    const onSubmit = vi.fn();
    const { result } = renderItemForm({ onSubmit });

    await typeMatchedProduct(result);
    act(() => {
      result.current.handleInputChange("location_id", "loc-1");
    });
    // The reader picks pieces where the catalogue counts kilograms.
    act(() => {
      result.current.handleInputChange("uom_id", PIECE);
    });

    expect(result.current.pendingUnitChoice).toEqual({
      template: {
        productName: "Rye flour",
        uomSymbol: "kg",
        uomName: "Kilogram",
      },
      chosenUomId: PIECE,
      chosenSymbol: "pcs",
      chosenName: "Piece",
      conversion: "refused",
    });

    act(() => {
      result.current.submit();
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("sends the confirmation the server requires once the choice is confirmed", async () => {
    catalogueKnows(KILOGRAM, "kg");
    const onSubmit = vi.fn();
    const { result } = renderItemForm({ onSubmit });

    await typeMatchedProduct(result);
    act(() => {
      result.current.handleInputChange("location_id", "loc-1");
      result.current.handleInputChange("quantity", "5");
    });
    // Grams convert into kilograms, so the quantity survives the change: this
    // test is about the confirmation, not about a value the unit cannot carry.
    act(() => {
      result.current.handleInputChange("uom_id", GRAM);
    });
    act(() => {
      result.current.resolveUnitChoice(true);
    });
    // The answer landed: the form re-rendered with it, and the save that
    // follows is the one the reader pressed.
    await waitFor(() => expect(result.current.pendingUnitChoice).toBeNull());
    act(() => {
      result.current.submit();
    });

    expect(onSubmit).toHaveBeenCalledOnce();
    const payload = onSubmit.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.uom_id).toBe(GRAM);
    expect(payload.unit_confirmed_over_template).toBe(true);
  });

  it("carries on with the save the press raised once the choice is confirmed", async () => {
    catalogueKnows(KILOGRAM, "kg");
    const onSubmit = vi.fn();
    const { result } = renderItemForm({ onSubmit });

    await typeMatchedProduct(result);
    act(() => {
      result.current.handleInputChange("location_id", "loc-1");
      result.current.handleInputChange("quantity", "1000");
    });
    act(() => {
      result.current.handleInputChange("uom_id", GRAM);
    });
    // The press that raised (or re-raised) the question is the reader's
    // request to save; the answer must not drop it.
    act(() => {
      result.current.submit();
    });
    expect(onSubmit).not.toHaveBeenCalled();

    act(() => {
      result.current.resolveUnitChoice(true);
    });

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    const payload = onSubmit.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.uom_id).toBe(GRAM);
    expect(payload.unit_confirmed_over_template).toBe(true);
  });

  it("saves in the product's own unit when the press's question is declined", async () => {
    catalogueKnows(KILOGRAM, "kg");
    const onSubmit = vi.fn();
    const { result } = renderItemForm({ onSubmit });

    await typeMatchedProduct(result);
    act(() => {
      result.current.handleInputChange("location_id", "loc-1");
      result.current.handleInputChange("quantity", "1000");
    });
    act(() => {
      result.current.handleInputChange("uom_id", GRAM);
    });
    act(() => {
      result.current.submit();
    });
    act(() => {
      result.current.resolveUnitChoice(false);
    });

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    const payload = onSubmit.mock.calls[0][0] as Record<string, unknown>;
    expect("uom_id" in payload).toBe(false);
  });

  it("puts the template's unit back when the choice is declined", async () => {
    catalogueKnows(KILOGRAM, "kg");
    const onSubmit = vi.fn();
    const { result } = renderItemForm({ onSubmit });

    await typeMatchedProduct(result);
    act(() => {
      result.current.handleInputChange("location_id", "loc-1");
      result.current.handleInputChange("quantity", "500");
    });
    act(() => {
      result.current.handleInputChange("uom_id", GRAM);
    });
    act(() => {
      result.current.resolveUnitChoice(false);
    });

    expect(result.current.pendingUnitChoice).toBeNull();
    expect(result.current.formData.uom_id).toBe(KILOGRAM);

    act(() => {
      result.current.submit();
    });
    // The template's own unit is not a choice: the form says nothing about
    // it and lets the server settle it.
    const payload = onSubmit.mock.calls[0][0] as Record<string, unknown>;
    expect("uom_id" in payload).toBe(false);
    expect(payload.unit_confirmed_over_template).toBeUndefined();
  });

  it("says nothing about the unit when the catalogue does not know the product", async () => {
    const onSubmit = vi.fn();
    const { result } = renderItemForm({ onSubmit });

    act(() => {
      result.current.handleInputChange("name", "Something local");
      result.current.handleInputChange("location_id", "loc-1");
    });
    await waitFor(() => expect(result.current.templateUnit).toBeNull());

    act(() => {
      result.current.submit();
    });

    const payload = onSubmit.mock.calls[0][0] as Record<string, unknown>;
    expect("uom_id" in payload).toBe(false);
    expect(payload.unit_confirmed_over_template).toBeUndefined();
  });

  it("holds the save while the catalogue cannot be asked, and saves once it answers", async () => {
    const lookups = vi.fn();
    server.use(
      http.get("/api/v1/items/product-templates/lookup", () => {
        lookups();
        return HttpResponse.json({ detail: "down" }, { status: 500 });
      }),
    );
    const onSubmit = vi.fn();
    const { result } = renderHook(
      () => ({ form: useItemForm({ onSubmit }), fetching: useIsFetching() }),
      { wrapper: QueryWrapper },
    );

    act(() => {
      result.current.form.handleInputChange("name", "Rye flour");
      result.current.form.handleInputChange("location_id", "loc-1");
    });
    // The form does not publish the failure; the read having settled is what
    // the press below depends on.
    await waitFor(() => expect(lookups).toHaveBeenCalledOnce());
    await waitFor(() => expect(result.current.fetching).toBe(0));

    catalogueKnows(KILOGRAM, "kg");
    act(() => {
      result.current.form.submit();
    });

    expect(onSubmit).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      "Could not check which unit this product is kept in. Try saving again.",
    );

    // The refused save asked again, so the second press has the answer.
    await waitFor(() =>
      expect(result.current.form.formData.uom_id).toBe(KILOGRAM),
    );
    act(() => {
      result.current.form.submit();
    });

    expect(onSubmit).toHaveBeenCalledOnce();
    const payload = onSubmit.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.name).toBe("Rye flour");
    // The template's own unit is the server's answer, not a choice to send.
    expect("uom_id" in payload).toBe(false);
  });

  it("confirms a unit change on an existing record without a dialog", async () => {
    const onSubmit = vi.fn();
    const { result } = renderItemForm({
      onSubmit,
      form: "item_edit",
      initialData: {
        name: "Sugar",
        location_id: "loc-1",
        quantity: "5",
        uom_id: KILOGRAM,
      },
    });

    act(() => {
      result.current.handleInputChange("uom_id", GRAM);
    });
    act(() => {
      result.current.submit();
    });

    // Nothing to ask: moving the record onto another unit is the choice, and
    // the server gets told it was made. The dialog belongs to the case where
    // the catalogue has an answer the reader has not seen yet.
    expect(result.current.pendingUnitChoice).toBeNull();
    const payload = onSubmit.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.uom_id).toBe(GRAM);
    expect(payload.unit_confirmed_over_template).toBe(true);
  });
});

describe("useItemForm — whether the chosen unit can be converted", () => {
  beforeEach(seededUnits);

  /** A kilogram product, then another unit picked for the new record. */
  async function pick(unit: string, onSubmit = vi.fn()) {
    const hook = renderItemForm({ onSubmit });
    await typeMatchedProduct(hook.result);
    act(() => {
      hook.result.current.handleInputChange("location_id", "loc-1");
      hook.result.current.handleInputChange("uom_id", unit);
    });
    return hook.result;
  }

  it.each([
    ["grams, by the unit's own factor", GRAM, [], "sameMeasure"],
    ["litres, which weigh nothing known", LITRE, [], "refused"],
    ["pieces the product says the weight of", PIECE, ["p"], "byPiece"],
    ["pieces the form can still say it for", PIECE, [], "needsPieceMeasure"],
  ])("knows it for %s", async (_name, unit, bridged, conversion) => {
    catalogueKnows(KILOGRAM, "kg", bridged);

    const result = await pick(unit);

    await waitFor(() =>
      expect(result.current.pendingUnitChoice?.conversion).toBe(conversion),
    );
  });

  // A default amount of 1 outlives the change of unit, so the save would go
  // through with a figure nobody read in that unit.
  /** Saves, and answers the question the save raises. */
  async function saveAnswering(
    result: Awaited<ReturnType<typeof pick>>,
    confirmed: boolean,
  ) {
    await waitFor(() =>
      expect(result.current.pendingUnitChoice).not.toBeNull(),
    );
    act(() => {
      result.current.submit();
    });
    act(() => {
      result.current.resolveUnitChoice(confirmed);
    });
    await act(async () => {});
  }

  // The default amount of 1 outlives the change of unit, so the save would go
  // through with a figure nobody read in the unit put back.
  it("does not save on its own once declining changes the unit back", async () => {
    catalogueKnows(KILOGRAM, "kg");
    const onSubmit = vi.fn();
    const result = await pick(LITRE, onSubmit);

    await saveAnswering(result, false);

    expect(result.current.formData.uom_id).toBe(KILOGRAM);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each([
    ["nothing typed", "", ""],
    ["no unit of the weight", "150", ""],
    ["a volume on something weighed", "150", LITRE],
  ])(
    "asks for one piece's weight before saving pieces, with %s",
    async (_name, weight, weightUom) => {
      catalogueKnows(KILOGRAM, "kg");
      const onSubmit = vi.fn();
      const result = await pick(PIECE, onSubmit);
      act(() => {
        result.current.handleInputChange("weight", weight);
        result.current.handleInputChange("weight_uom_id", weightUom);
      });

      await saveAnswering(result, true);

      expect(result.current.errors.weight).toBe(
        "Say what one piece weighs or holds, in a unit that converts into kg.",
      );
      expect(onSubmit).not.toHaveBeenCalled();
    },
  );

  it("takes the weight's message away once its unit is chosen", async () => {
    catalogueKnows(KILOGRAM, "kg");
    const result = await pick(PIECE);
    act(() => {
      result.current.handleInputChange("weight", "150");
    });
    await saveAnswering(result, true);
    expect(result.current.errors.weight).toBeDefined();

    act(() => {
      result.current.handleInputChange("weight_uom_id", GRAM);
    });

    expect(result.current.errors.weight).toBeUndefined();
  });

  it("saves pieces once one piece's weight is given", async () => {
    catalogueKnows(KILOGRAM, "kg");
    const onSubmit = vi.fn();
    const result = await pick(PIECE, onSubmit);
    act(() => {
      result.current.handleInputChange("weight", "150");
      result.current.handleInputChange("weight_uom_id", GRAM);
    });

    await saveAnswering(result, true);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      uom_id: PIECE,
      weight_value: 150,
      weight_uom_id: GRAM,
    });
  });
});

describe("useItemForm — what a unit change says about the quantity", () => {
  beforeEach(() => {
    vi.mocked(toast.info).mockClear();
  });

  /** StrictMode runs every state updater twice, as the dev build does. */
  async function renderStrictForm(quantity: string, uomId: string) {
    const rendered = renderHook(
      () =>
        useItemForm({
          onSubmit: vi.fn(),
          form: "item_edit",
          initialData: {
            name: "Sugar",
            location_id: "loc-1",
            quantity,
            uom_id: uomId,
          },
        }),
      { wrapper: QueryWrapper, reactStrictMode: true },
    );
    // Without the unit catalogue nothing converts.
    await waitFor(() =>
      expect(rendered.result.current.uomCategoryName).toBeTruthy(),
    );
    return rendered;
  }

  it("says once that the quantity was cleared", async () => {
    const { result } = await renderStrictForm("5", KILOGRAM);

    act(() => {
      result.current.handleInputChange("uom_id", PIECE);
    });

    expect(result.current.formData.quantity).toBe("");
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith(
      "Quantity cleared — the new unit measures something else.",
    );
  });

  it("converts from the unit the form holds, before it has rendered", async () => {
    const { result } = await renderStrictForm("500", GRAM);

    act(() => {
      result.current.handleInputChange("uom_id", KILOGRAM);
      result.current.handleInputChange("uom_id", GRAM);
    });

    expect(result.current.formData.quantity).toBe("500");
    // One notice for each of the two changes.
    expect(toast.info).toHaveBeenCalledTimes(2);
  });

  it("says it when another edit renders before the unit change does", async () => {
    const { result } = await renderStrictForm("5", KILOGRAM);

    act(() => {
      result.current.handleInputChange("name", "Brown sugar");
      // React renders the name first, and the transition in a later pass.
      startTransition(() => {
        result.current.handleInputChange("uom_id", PIECE);
      });
    });

    expect(result.current.formData.name).toBe("Brown sugar");
    expect(result.current.formData.quantity).toBe("");
    expect(toast.info).toHaveBeenCalledTimes(1);
  });
});
