import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { addDays, format } from "date-fns";
import { MemoryRouter } from "react-router-dom";
import { FinishRunAction } from "./FinishRunAction";
import { StartRunAction } from "./StartRunAction";
import { todayIso } from "@/utils/formatters";
import type { ProductionOrder } from "@/modules/maker/types/maker";
import { productionOrder, productionOrderLine } from "@/test/factories/maker";

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  finish: vi.fn(),
  batches: {
    payload: [] as { template_id: string; lot_id: string; quantity: string }[],
    short: new Set<string>(),
  },
}));

// The plan the server makes is not the subject here: what the dialog does
// with the choice is.
vi.mock("@/modules/maker/hooks/useBatchChoice", () => ({
  useBatchChoice: () => ({
    plans: [],
    choices: {},
    choose: vi.fn(),
    short: mocks.batches.short,
    payload: mocks.batches.payload,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useStartProduction: () => ({ mutateAsync: mocks.start, isPending: false }),
  useFinishProduction: () => ({ mutateAsync: mocks.finish, isPending: false }),
}));

vi.mock("@/hooks/useActiveProfile", () => ({
  useActiveProfile: () => null,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const order = {
  id: "ord-1",
  planned_qty: "10",
  output_uom_symbol: "L",
} as unknown as ProductionOrder;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.start.mockResolvedValue({});
  mocks.finish.mockResolvedValue({});
  mocks.batches.payload = [];
  mocks.batches.short = new Set();
});

describe("StartRunAction", () => {
  it("asks for the day, then starts the run on it", async () => {
    render(
      <MemoryRouter>
        <StartRunAction order={order} onShortage={vi.fn()} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId("maker-detail-start-button"));
    const dialog = screen.getByRole("alertdialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Start batch" }),
      );
    });

    expect(mocks.start.mock.calls[0][0]).toEqual({
      orderId: "ord-1",
      data: { started_on: todayIso(), ingredient_lots: undefined },
    });
  });

  it("starts the run on the batches the person chose", async () => {
    const chosen = { template_id: "t1", lot_id: "lot-9", quantity: "6" };
    mocks.batches.payload = [chosen];
    render(
      <MemoryRouter>
        <StartRunAction order={order} onShortage={vi.fn()} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId("maker-detail-start-button"));
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Start batch",
        }),
      );
    });

    expect(mocks.start.mock.calls[0][0].data.ingredient_lots).toEqual([chosen]);
  });

  it("will not start while a chosen batch cannot give what the run needs", async () => {
    mocks.batches.short = new Set(["t1"]);
    render(
      <MemoryRouter>
        <StartRunAction order={order} onShortage={vi.fn()} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId("maker-detail-start-button"));

    const start = within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Start batch",
    });
    expect((start as HTMLButtonElement).disabled).toBe(true);
  });

  it("hands a shortage refusal to the page's own dialog", async () => {
    const onShortage = vi.fn();
    render(
      <MemoryRouter>
        <StartRunAction order={order} onShortage={onShortage} />
      </MemoryRouter>,
    );
    const refusal = {
      response: {
        data: {
          detail: {
            error: "insufficient_stock",
            shortages: [{ child_template_id: "t1" }],
            short_at_create: true,
          },
        },
      },
    };
    mocks.start.mockRejectedValueOnce(refusal);
    fireEvent.click(screen.getByTestId("maker-detail-start-button"));
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Start batch",
        }),
      );
    });

    await waitFor(() =>
      expect(onShortage).toHaveBeenCalledWith(
        [{ child_template_id: "t1" }],
        true,
      ),
    );
  });
});

describe("FinishRunAction", () => {
  it("finishes with what the whole run made and the day it closed", async () => {
    render(<FinishRunAction order={order} />);
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "9" },
    });
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Finish batch",
        }),
      );
    });

    expect(mocks.finish.mock.calls[0][0]).toEqual({
      orderId: "ord-1",
      data: {
        actual_qty: "9",
        finished_on: todayIso(),
        output_lot_name: undefined,
        best_before: undefined,
      },
    });
  });

  it("dates the closing quantity from the product's shelf life, as the server would", async () => {
    render(
      <FinishRunAction
        order={{ ...order, shelf_life_days: 30 } as ProductionOrder}
      />,
    );
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "9" },
    });
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Finish batch",
        }),
      );
    });

    expect(mocks.finish.mock.calls[0][0].data.best_before).toBe(
      format(addDays(new Date(), 30), "yyyy-MM-dd"),
    );
  });

  it("asks how much the run made instead of taking the plan", () => {
    render(<FinishRunAction order={order} />);
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));

    const qty = screen.getByTestId(
      "maker-finish-actual-qty-input",
    ) as HTMLInputElement;
    expect(qty.placeholder).toBe("");
    expect(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Finish batch",
      }),
    ).toBeDisabled();
  });

  it("leaves the quantity out after portions, saying it is what they add up to", async () => {
    render(
      <FinishRunAction
        order={
          {
            ...order,
            portions: [
              { id: "p1", qty: "1", made_on: "2026-12-01", created_at: "" },
              { id: "p2", qty: "0.5", made_on: "2026-12-02", created_at: "" },
            ],
          } as ProductionOrder
        }
      />,
    );
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));

    expect(screen.getByText(/they add up to: 1\.5/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Finish batch",
        }),
      );
    });

    expect(mocks.finish.mock.calls[0][0].data.actual_qty).toBeUndefined();
  });

  it("opens on the run's own batch", async () => {
    render(
      <FinishRunAction
        order={{ ...order, output_lot_name: "Barn smoke" } as ProductionOrder}
      />,
    );
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "9" },
    });
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Finish batch",
        }),
      );
    });

    expect(mocks.finish.mock.calls[0][0].data.output_lot_name).toBe(
      "Barn smoke",
    );
  });

  it("keeps a refused finish open as typed, and opens on empty fields the next time", async () => {
    mocks.finish.mockRejectedValueOnce(new Error("refused"));
    render(<FinishRunAction order={order} />);
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "5" },
    });
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Finish batch",
        }),
      );
    });
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(
      (screen.getByTestId("maker-finish-actual-qty-input") as HTMLInputElement)
        .value,
    ).toBe("5");

    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Cancel",
      }),
    );
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    expect(
      (screen.getByTestId("maker-finish-actual-qty-input") as HTMLInputElement)
        .value,
    ).toBe("");
  });

  it("asks before closing far above the plan, naming the extra quantity", async () => {
    render(<FinishRunAction order={order} />);
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "59" },
    });
    const dialog = screen.getByRole("alertdialog");
    const finishButton = within(dialog).getByRole("button", {
      name: "Finish batch",
    }) as HTMLButtonElement;

    const notice = screen.getByTestId("maker-overproduction-notice");
    expect(notice.textContent).toContain("49");
    expect(notice.textContent).toContain("Unless you change the ingredients");
    expect(finishButton.disabled).toBe(true);

    fireEvent.click(screen.getByTestId("maker-overproduction-confirm"));
    expect(finishButton.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(finishButton);
    });
    expect(mocks.finish.mock.calls[0][0].data.actual_qty).toBe("59");
  });

  it("says what each ingredient really used, starting at what the start took", async () => {
    const started = productionOrder({
      status: "IN_PROGRESS",
      planned_qty: "10",
      output_uom_symbol: "L",
      consumption_rule: "WARN",
      lines: [
        productionOrderLine({
          child_template_id: "tomatoes",
          child_template_name: "Tomatoes",
          unit: "kg",
          consumed_qty: "5.0000",
        }),
      ],
    });
    render(<FinishRunAction order={started} />);
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "9" },
    });
    const field = screen.getByTestId("maker-used-tomatoes") as HTMLInputElement;
    expect(field.value).toBe("5");

    fireEvent.change(field, { target: { value: "4" } });
    const finishButton = within(screen.getByRole("alertdialog")).getByRole(
      "button",
      { name: "Finish batch" },
    ) as HTMLButtonElement;
    expect(screen.getByTestId("maker-used-warning").textContent).toContain(
      "−1",
    );
    expect(finishButton.disabled).toBe(true);
    fireEvent.click(screen.getByTestId("maker-used-confirm"));
    await act(async () => {
      fireEvent.click(finishButton);
    });

    expect(mocks.finish.mock.calls[0][0].data).toMatchObject({
      used: [{ template_id: "tomatoes", qty: "4.0000" }],
      confirm_difference: true,
    });
  });

  const smoked = productionOrder({
    status: "IN_PROGRESS",
    planned_qty: "1.5",
    output_uom_symbol: "kg",
    output_template_name: "Smoked bacon",
    output_lot_name: "BACON-0001",
    output_grams_per_unit: "1000",
    expected_loss_pct: "25",
    lines: [
      productionOrderLine({
        id: "line-belly",
        child_template_id: "belly",
        child_template_name: "Pork belly",
        unit: "kg",
        consumed_qty: "1.9500",
        grams_per_unit: "1000",
      }),
      productionOrderLine({
        id: "line-salt",
        child_template_id: "salt",
        child_template_name: "Curing salt",
        unit: "kg",
        consumed_qty: "0.0351",
        grams_per_unit: "1000",
      }),
      productionOrderLine({
        id: "line-casing",
        child_template_id: "casing",
        child_template_name: "Casing",
        unit: "pcs",
        consumed_qty: "2",
        grams_per_unit: null,
      }),
    ],
  });

  it("says what went in, what came out and the loss against the one expected", () => {
    render(<FinishRunAction order={smoked} />);
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("Smoked bacon · BACON-0001");

    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.45" },
    });

    // 1950 g of belly and 35.1 g of salt; the casing has no weight.
    expect(screen.getByTestId("maker-finish-loss")).toHaveTextContent(
      "1.99 kg went in, 1.45 kg came out: a processing loss of 27% (25% expected).",
    );
  });

  it("counts the loss from the ingredients as corrected", () => {
    render(<FinishRunAction order={smoked} />);
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.45" },
    });
    fireEvent.change(screen.getByTestId("maker-used-belly"), {
      target: { value: "2.4" },
    });

    expect(screen.getByTestId("maker-finish-loss")).toHaveTextContent(
      "2.44 kg went in, 1.45 kg came out: a processing loss of 40.5% (25% expected).",
    );
  });

  it("names no expected loss where the recipe states none", () => {
    render(<FinishRunAction order={{ ...smoked, expected_loss_pct: null }} />);
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.45" },
    });

    const sentence = screen.getByTestId("maker-finish-loss");
    expect(sentence).toHaveTextContent("a processing loss of 27%.");
    expect(sentence).not.toHaveTextContent("expected");
  });

  it("asks the expiry date right after the quantity and folds the corrections", () => {
    render(<FinishRunAction order={smoked} />);
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));

    const qty = screen.getByTestId("maker-finish-actual-qty-input");
    const useBy = screen.getByLabelText("Expiry date");
    const day = screen.getByLabelText("Day it finished");
    expect(
      qty.compareDocumentPosition(useBy) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      useBy.compareDocumentPosition(day) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const fold = screen
      .getByTestId("maker-used-ingredients")
      .closest("details");
    expect(fold).not.toBeNull();
    expect(fold).not.toHaveAttribute("open");
    expect(fold).toHaveTextContent(
      "A different amount went in than planned? Correct the ingredients",
    );
  });

  it("does not ask for a quantity within a quarter of the plan", async () => {
    render(<FinishRunAction order={order} />);
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "12" },
    });

    expect(screen.queryByTestId("maker-overproduction-notice")).toBeNull();
  });
});
