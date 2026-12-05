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
        within(dialog).getByRole("button", { name: "Start run" }),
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
          name: "Start run",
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
      name: "Start run",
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
          name: "Start run",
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
          name: "Finish run",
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
          name: "Finish run",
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
        name: "Finish run",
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
          name: "Finish run",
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
          name: "Finish run",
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
          name: "Finish run",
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
      name: "Finish run",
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
      { name: "Finish run" },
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

  it("does not ask for a quantity within a quarter of the plan", async () => {
    render(<FinishRunAction order={order} />);
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "12" },
    });

    expect(screen.queryByTestId("maker-overproduction-notice")).toBeNull();
  });

  it("judges the portions a run closes at when the quantity is left empty", () => {
    const portionsOrder = productionOrder({
      planned_qty: "1.89",
      output_uom_symbol: "kg",
      from_ingredients: {
        method: "WEIGHT",
        batches: "1",
        ingredients: [],
        recipe_yield_qty: "1.89",
        put_in_qty: "2.36",
      },
      portions: [
        { id: "p1", qty: "10", made_on: "2026-12-01", created_at: "" },
        { id: "p2", qty: "8.5", made_on: "2026-12-02", created_at: "" },
      ],
    });
    render(<FinishRunAction order={portionsOrder} />);
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));

    const notice = screen.getByTestId("maker-overproduction-notice");
    expect(notice.textContent).toContain("estimated from the ingredients");
    expect(notice.textContent).toContain("went into this run");
    // A BOM may leave out water or another ingredient it does not list, so
    // the sentence names the listed ingredients rather than denying that
    // anything more can come out.
    expect(notice.textContent).not.toContain("cannot come out");
    expect(notice.textContent).toContain("may not list everything");
    const finishButton = within(screen.getByRole("alertdialog")).getByRole(
      "button",
      { name: "Finish run" },
    ) as HTMLButtonElement;
    expect(finishButton.disabled).toBe(true);

    fireEvent.click(screen.getByTestId("maker-overproduction-confirm"));
    expect(finishButton.disabled).toBe(false);

    // Every opening starts from no answer, also when the quantity is still
    // the portions' sum rather than a typed one.
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Cancel",
      }),
    );
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    expect(
      (
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Finish run",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("asks before finishing a run sized by its ingredients far above the estimate", () => {
    const fromIngredients = productionOrder({
      planned_qty: "1.89",
      output_uom_symbol: "kg",
      from_ingredients: {
        method: "WEIGHT",
        batches: "1",
        ingredients: [],
        recipe_yield_qty: "1.89",
        put_in_qty: "2.36",
      },
    });
    render(<FinishRunAction order={fromIngredients} />);
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "18.5" },
    });

    const notice = screen.getByTestId("maker-overproduction-notice");
    expect(notice.textContent).toContain("estimated from the ingredients");
    expect(notice.textContent).toContain("went into this run");
    const finishButton = within(screen.getByRole("alertdialog")).getByRole(
      "button",
      { name: "Finish run" },
    ) as HTMLButtonElement;
    expect(finishButton.disabled).toBe(true);

    fireEvent.click(screen.getByTestId("maker-overproduction-confirm"));
    expect(finishButton.disabled).toBe(false);
  });

  it("asks against the ingredients the finish states as used", () => {
    const spent = productionOrder({
      status: "IN_PROGRESS",
      planned_qty: "1.89",
      output_uom_symbol: "kg",
      lines: [
        productionOrderLine({
          child_template_id: "pork",
          child_template_name: "Pork belly",
          unit: "kg",
          consumed_qty: "2.3600",
        }),
      ],
      from_ingredients: {
        method: "WEIGHT",
        batches: "1",
        ingredients: [
          {
            template_id: "pork",
            name: "Pork belly",
            qty: "2.36",
            uom_id: "kg",
            uom_symbol: "kg",
            put_in_qty: "2.36",
          },
        ],
        recipe_yield_qty: "1.89",
        put_in_qty: "2.36",
      },
    });
    render(<FinishRunAction order={spent} />);
    fireEvent.click(screen.getByTestId("maker-detail-finish-button"));
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.5" },
    });
    fireEvent.change(screen.getByTestId("maker-used-pork"), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByTestId("maker-used-confirm"));

    const notice = screen.getByTestId("maker-overproduction-notice");
    expect(notice.textContent).toContain("went into this run");
    expect(notice.textContent).toContain("1 kg");
    const finish = within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Finish run",
    }) as HTMLButtonElement;
    expect(finish.disabled).toBe(true);

    fireEvent.click(screen.getByTestId("maker-overproduction-confirm"));
    expect(finish.disabled).toBe(false);
  });
});
