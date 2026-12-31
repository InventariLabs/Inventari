import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, render } from "@testing-library/react";
import { createRef } from "react";
import { MemoryRouter } from "react-router-dom";
import { GoodBatchActions, type GoodBatchHandle } from "./GoodBatchActions";
import { productionOrder } from "@/test/factories/maker";

const mocks = vi.hoisted(() => ({ update: vi.fn(), navigate: vi.fn() }));

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useUpdateProductionOrder: () => ({ mutate: mocks.update, isPending: false }),
}));
vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => mocks.navigate,
}));

beforeEach(() => {
  mocks.update.mockClear();
  mocks.navigate.mockClear();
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

  it("opens the start page to make it again", () => {
    const handle = renderActions(true);

    act(() => handle.current?.open());

    expect(mocks.navigate).toHaveBeenCalledWith(
      "/maker/production/new?again=ord-1",
    );
  });
});
