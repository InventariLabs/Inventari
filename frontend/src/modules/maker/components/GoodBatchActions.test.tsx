import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, render } from "@testing-library/react";
import { createRef } from "react";
import { MemoryRouter } from "react-router-dom";
import { GoodBatchActions, type GoodBatchHandle } from "./GoodBatchActions";
import { productionOrder, productionOrderLine } from "@/test/factories/maker";
import type { PreselectedProduct } from "@/modules/maker/hooks/useProductionSheet";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  opened: [] as (PreselectedProduct | undefined)[],
}));

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useUpdateProductionOrder: () => ({ mutate: mocks.update, isPending: false }),
}));

vi.mock("@/modules/maker/components/ProductionCreateSheet", () => ({
  ProductionCreateSheet: ({
    open,
    preselectedProduct,
  }: {
    open: boolean;
    preselectedProduct?: PreselectedProduct;
  }) => {
    if (open) mocks.opened.push(preselectedProduct);
    return null;
  },
}));

beforeEach(() => {
  mocks.update.mockClear();
  mocks.opened.length = 0;
});

function renderActions(goodBatch: boolean) {
  const handle = createRef<GoodBatchHandle>();
  render(
    <MemoryRouter>
      <GoodBatchActions
        handle={handle}
        order={productionOrder({
          status: "COMPLETED",
          good_batch: goodBatch,
          recipe_id: "recipe-1",
          output_template_name: "Sausage",
          from_ingredients: {
            method: "WEIGHT",
            batches: "4",
            recipe_yield_qty: "0.76",
            ingredients: [
              { template_id: "belly", qty: "2.4", uom_id: "kg" },
              { template_id: "salt", qty: "72", uom_id: "g" },
            ],
          },
        })}
      />
    </MemoryRouter>,
  );
  return handle;
}

describe("a closed run's batch", () => {
  it("is marked as especially good", () => {
    const handle = renderActions(false);

    act(() => handle.current?.toggleGood());

    expect(mocks.update).toHaveBeenCalledWith({
      orderId: "ord-1",
      data: { good_batch: true },
    });
  });

  it("takes the mark back", () => {
    const handle = renderActions(true);

    act(() => handle.current?.toggleGood());

    expect(mocks.update).toHaveBeenCalledWith({
      orderId: "ord-1",
      data: { good_batch: false },
    });
  });

  it("is made again from its recipe and what it put in", () => {
    const handle = renderActions(true);

    act(() => handle.current?.open());

    expect(mocks.opened.at(-1)).toEqual({
      output_template_id: "tpl-output",
      name: "Sausage",
      recipe_id: "recipe-1",
      like: {
        belly: { qty: 2.4, uomId: "kg" },
        salt: { qty: 72, uomId: "g" },
      },
    });
  });

  it("is made again sized by its output when that is how it was made", () => {
    // Its rows hold the flour of a starter made on the way, summed with the
    // bread's own: the form opens at the 4 kg everything was counted from.
    const handle = createRef<GoodBatchHandle>();
    render(
      <MemoryRouter>
        <GoodBatchActions
          handle={handle}
          order={productionOrder({
            status: "COMPLETED",
            recipe_id: "recipe-1",
            output_template_name: "Bread",
            planned_qty: "4.000",
            actual_qty: "3.900",
            from_ingredients: null,
            lines: [
              productionOrderLine({
                child_template_id: "flour",
                consumed_qty: "2.8",
              }),
            ],
          })}
        />
      </MemoryRouter>,
    );

    act(() => handle.current?.open());

    expect(mocks.opened.at(-1)).toEqual({
      output_template_id: "tpl-output",
      name: "Bread",
      recipe_id: "recipe-1",
      quantity: "4",
    });
  });
});
