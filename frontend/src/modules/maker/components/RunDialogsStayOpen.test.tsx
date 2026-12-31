import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRef } from "react";
import { act, fireEvent, render, screen, waitFor } from "@/test/utils";
import i18n from "@/i18n/config";
import { FinishRunStep } from "@/modules/maker/components/FinishRunStep";
import { ReverseRunAction } from "@/modules/maker/components/ReverseRunAction";
import type { RunActionHandle } from "@/modules/maker/lib/runActionHandle";
import type { ProductionOrder } from "@/modules/maker/types/maker";

const mocks = vi.hoisted(() => ({
  finish: vi.fn(),
  reverse: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));
vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => true,
  useCanManage: () => true,
}));
vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useFinishProduction: () => ({
    mutateAsync: mocks.finish,
    isPending: false,
  }),
  useReverseProduction: () => ({
    mutateAsync: mocks.reverse,
    isPending: false,
  }),
}));

const run = {
  id: "ord-1",
  status: "IN_PROGRESS",
  planned_qty: "10",
  output_uom_symbol: "kg",
  shelf_life_days: null,
} as unknown as ProductionOrder;

/** The refusal the server sends: a 4xx whose detail is a sentence for a person. */
function refusal(detail: string) {
  return Object.assign(new Error("refused"), {
    isAxiosError: true,
    response: { status: 400, data: { detail } },
  });
}

const finishStep = () => (
  <FinishRunStep order={run} title="Weigh the result" number={2} open />
);

describe("a run's finish and undo on a refusal", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps the finish step as typed, with the refusal beside the button", async () => {
    mocks.finish.mockRejectedValueOnce(
      refusal("The run has already put 7 kg on the shelf."),
    );
    render(finishStep());
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "5" },
    });
    fireEvent.click(screen.getByTestId("maker-finish-submit"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The run has already put 7 kg on the shelf.",
    );
    expect(screen.getByTestId("maker-finish-actual-qty-input")).toHaveValue(
      "5",
    );
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it("says the run is finished once the server accepts the quantity", async () => {
    mocks.finish.mockResolvedValueOnce({});
    render(finishStep());
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByTestId("maker-finish-submit"));

    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sends a quantity typed with a decimal comma", async () => {
    await act(() => i18n.changeLanguage("pl"));
    try {
      mocks.finish.mockResolvedValueOnce({});
      render(finishStep());
      const output = screen.getByTestId("maker-finish-actual-qty-input");
      fireEvent.change(output, { target: { value: "4,5" } });
      expect(output).toHaveValue("4,5");
      fireEvent.click(screen.getByTestId("maker-finish-submit"));

      await waitFor(() =>
        expect(mocks.finish).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ actual_qty: "4.5" }),
          }),
        ),
      );
    } finally {
      await act(() => i18n.changeLanguage("en"));
    }
  });

  it("keeps the undo dialog open with the reason it was refused", async () => {
    mocks.reverse.mockRejectedValueOnce(
      refusal("Some of what it made has already left its location."),
    );
    const handle = createRef<RunActionHandle>();
    render(<ReverseRunAction orderId={run.id} handle={handle} />);

    act(() => handle.current?.open());
    fireEvent.click(screen.getByRole("button", { name: "Yes, undo finish" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Some of what it made has already left its location.",
    );
  });
});
