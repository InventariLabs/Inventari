import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { addDays, format } from "date-fns";
import { FinishRunStep } from "./FinishRunStep";
import { todayIso } from "@/utils/formatters";
import { useFormGuardStore } from "@/store/formGuardStore";
import type { ProductionOrder } from "@/modules/maker/types/maker";
import { productionOrder, productionOrderLine } from "@/test/factories/maker";

const mocks = vi.hoisted(() => ({
  finish: vi.fn(),
}));

vi.mock("@/modules/maker/hooks/useProduction", () => ({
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

const heldBatch = {
  lot_id: "lot-1",
  lot_name: "Słoiki 400 g",
  status: "quarantined",
  status_reason: "one lid did not seal",
};

const quarantinedRun = productionOrder({
  status: "IN_PROGRESS",
  planned_qty: "1.82",
  output_uom_symbol: "kg",
  output_lot_id: "lot-1",
  output_lot_name: "Słoiki 400 g",
  output_lot_status: "quarantined",
  output_batches: [heldBatch],
  portions: [
    {
      id: "p1",
      qty: "1.2",
      made_on: "2026-12-01",
      created_at: "",
      lot_name: "Słoiki 400 g",
    },
  ],
});

function Finish({ order }: { order: ProductionOrder }) {
  return (
    <FinishRunStep order={order} title="Weigh the result" number={2} open />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.finish.mockResolvedValue({});
});

describe("FinishRunStep", () => {
  afterEach(() => useFormGuardStore.getState().setDirtyForm(null));

  it("asks before a navigation throws away what was typed into the finish step", () => {
    render(<Finish order={order} />);
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();

    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "9" },
    });
    expect(useFormGuardStore.getState().dirtyForm).toBe("The batch");

    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "" },
    });
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();
  });

  it("finishes with what the whole run made and the day it closed", async () => {
    render(<Finish order={order} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "9" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-finish-submit"));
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
      <Finish order={{ ...order, shelf_life_days: 30 } as ProductionOrder} />,
    );
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "9" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-finish-submit"));
    });

    expect(mocks.finish.mock.calls[0][0].data.best_before).toBe(
      format(addDays(new Date(), 30), "yyyy-MM-dd"),
    );
  });

  it("asks how much the run made instead of taking the plan", () => {
    render(<Finish order={order} />);

    const qty = screen.getByTestId(
      "maker-finish-actual-qty-input",
    ) as HTMLInputElement;
    expect(qty.placeholder).toBe("");
    expect(screen.getByTestId("maker-finish-submit")).toBeDisabled();
  });

  it.each([
    ["planned by its output", null, "the plan was 10 L."],
    [
      "planned from its ingredients",
      { method: "WEIGHT", batches: "1" },
      "the estimate was 10 L.",
    ],
  ])(
    "says what was expected while nothing is on the shelf (%s)",
    (_, fromIngredients, expected) => {
      render(
        <Finish
          order={
            { ...order, from_ingredients: fromIngredients } as ProductionOrder
          }
        />,
      );

      expect(screen.getByTestId("maker-finish-card")).toHaveTextContent(
        expected,
      );
    },
  );

  it("says what the button waits for: a quantity, and one above zero", () => {
    render(<Finish order={order} />);
    const field = screen.getByTestId("maker-finish-actual-qty-input");
    const finish = screen.getByTestId("maker-finish-submit");
    expect(finish).toBeDisabled();
    expect(finish).toHaveAccessibleDescription(
      "Fill in: How much the whole batch made.",
    );

    fireEvent.change(field, { target: { value: "-3" } });
    expect(finish).toBeDisabled();
    expect(finish).not.toHaveAccessibleDescription();
    // The unit printed in the field is read with it.
    expect(field).toHaveAccessibleDescription(
      "L Enter a quantity greater than zero.",
    );

    fireEvent.change(field, { target: { value: "9" } });
    expect(finish).toBeEnabled();
    expect(field).toHaveAccessibleDescription("L");
  });

  it("leaves the quantity out after portions, saying it is what they add up to", async () => {
    render(
      <Finish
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

    const sentence = screen.getByText(/they add up to: 1\.5/);
    // The number and its unit stay on one line, and the field, which names
    // the unit beside it, holds the number alone.
    expect(sentence.textContent).toContain("1.5\u00a0L");
    expect(
      screen.getByTestId<HTMLInputElement>("maker-finish-actual-qty-input")
        .placeholder,
    ).toBe("1.5");
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-finish-submit"));
    });

    expect(mocks.finish.mock.calls[0][0].data.actual_qty).toBeUndefined();
  });

  it("opens on the run's own batch", async () => {
    render(
      <Finish
        order={{ ...order, output_lot_name: "Barn smoke" } as ProductionOrder}
      />,
    );
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "9" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-finish-submit"));
    });

    expect(mocks.finish.mock.calls[0][0].data.output_lot_name).toBe(
      "Barn smoke",
    );
  });

  it("names a quarantined batch and waits for the person to choose it or another", () => {
    render(<Finish order={quarantinedRun} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.82" },
    });

    const notice = screen.getByTestId("maker-finish-held-batch");
    expect(notice).toHaveTextContent("Słoiki 400 g");
    expect(notice).toHaveTextContent("On hold");
    expect(notice).toHaveTextContent("one lid did not seal");
    const finishButton = screen.getByTestId(
      "maker-finish-submit",
    ) as HTMLButtonElement;
    expect(finishButton).toBeDisabled();

    // Outside the fields' scroll layer, so never out of view while the
    // button beside it is disabled.
    expect(notice.closest(".overflow-y-auto")).toBeNull();

    fireEvent.change(screen.getByTestId("maker-finish-batch"), {
      target: { value: "Słoiki 400 g — nowa" },
    });

    expect(screen.queryByTestId("maker-finish-held-batch")).toBeNull();
    expect(finishButton).not.toBeDisabled();
  });

  it("keeps the warning when the field is emptied, because empty keeps the run's batch", () => {
    render(<Finish order={quarantinedRun} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.82" },
    });
    const finishButton = screen.getByTestId(
      "maker-finish-submit",
    ) as HTMLButtonElement;

    fireEvent.change(screen.getByTestId("maker-finish-batch"), {
      target: { value: "" },
    });

    expect(screen.getByTestId("maker-finish-held-batch")).toBeInTheDocument();
    expect(finishButton).toBeDisabled();
  });

  it("reads the run's own batch state from the single-batch fields", () => {
    render(
      <Finish
        order={
          {
            ...order,
            status: "IN_PROGRESS",
            output_lot_name: "Słoiki 400 g",
            output_lot_status: "quarantined",
            portions: [
              {
                id: "p1",
                qty: "1.2",
                made_on: "2026-12-01",
                created_at: "",
                lot_name: "Słoiki 400 g",
              },
            ],
          } as ProductionOrder
        }
      />,
    );
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.82" },
    });

    expect(screen.getByTestId("maker-finish-held-batch")).toHaveTextContent(
      "Słoiki 400 g — On hold, no reason given",
    );
  });

  it("does not finish into a quarantined batch until the person ticks it", async () => {
    render(<Finish order={quarantinedRun} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.82" },
    });
    const finishButton = screen.getByTestId(
      "maker-finish-submit",
    ) as HTMLButtonElement;

    await act(async () => {
      fireEvent.click(finishButton);
    });

    expect(mocks.finish).not.toHaveBeenCalled();
    expect(screen.getByTestId("maker-finish-held-batch")).toBeInTheDocument();
  });

  it("puts what is left into a quarantined batch once the person ticks it", async () => {
    render(<Finish order={quarantinedRun} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.82" },
    });
    fireEvent.click(screen.getByTestId("maker-finish-held-confirm"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-finish-submit"));
    });

    expect(mocks.finish.mock.calls[0][0].data.output_lot_name).toBe(
      "Słoiki 400 g",
    );
  });

  it("says nothing about the hold when the portions already hold the whole output", () => {
    render(<Finish order={quarantinedRun} />);

    const finishButton = screen.getByTestId(
      "maker-finish-submit",
    ) as HTMLButtonElement;
    expect(screen.queryByTestId("maker-finish-held-batch")).toBeNull();
    expect(screen.queryByTestId("maker-finish-held-confirm")).toBeNull();
    expect(finishButton).not.toBeDisabled();
  });

  it("says nothing about the hold when the typed quantity is what the portions add up to", () => {
    render(<Finish order={quarantinedRun} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.2" },
    });

    const finishButton = screen.getByTestId(
      "maker-finish-submit",
    ) as HTMLButtonElement;
    expect(screen.queryByTestId("maker-finish-held-batch")).toBeNull();
    expect(finishButton).not.toBeDisabled();
  });

  it("warns when the typed quantity leaves output beyond the portions", () => {
    render(<Finish order={quarantinedRun} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.5" },
    });

    expect(screen.getByTestId("maker-finish-held-batch")).toBeInTheDocument();
    expect(
      (screen.getByTestId("maker-finish-submit") as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("reads the hold of the batch the run was planned with, before it filed output", () => {
    render(
      <Finish
        order={
          {
            status: "IN_PROGRESS",
            planned_qty: "1.82",
            output_uom_symbol: "kg",
            output_lot_name: "Słoiki 400 g",
            held_batches: [heldBatch],
          } as ProductionOrder
        }
      />,
    );
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.82" },
    });

    expect(screen.getByTestId("maker-finish-held-batch")).toHaveTextContent(
      "Słoiki 400 g — On hold: one lid did not seal",
    );
    expect(
      (screen.getByTestId("maker-finish-submit") as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("recognises a held batch of the product typed by name", () => {
    render(
      <Finish
        order={
          {
            status: "IN_PROGRESS",
            planned_qty: "1.82",
            output_uom_symbol: "kg",
            held_batches: [heldBatch],
          } as ProductionOrder
        }
      />,
    );
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.82" },
    });
    fireEvent.change(screen.getByTestId("maker-finish-batch"), {
      target: { value: "Słoiki 400 g" },
    });

    expect(screen.getByTestId("maker-finish-held-batch")).toHaveTextContent(
      "Słoiki 400 g",
    );
    const finishButton = screen.getByTestId(
      "maker-finish-submit",
    ) as HTMLButtonElement;
    expect(finishButton).toBeDisabled();

    fireEvent.change(screen.getByTestId("maker-finish-batch"), {
      target: { value: "Słoiki 400 g — nowa" },
    });
    expect(screen.queryByTestId("maker-finish-held-batch")).toBeNull();
    expect(finishButton).not.toBeDisabled();
  });

  it("keeps a refused finish as typed, with the reason beside it", async () => {
    mocks.finish.mockRejectedValueOnce(new Error("refused"));
    render(<Finish order={order} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "5" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-finish-submit"));
    });
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(
      (screen.getByTestId("maker-finish-actual-qty-input") as HTMLInputElement)
        .value,
    ).toBe("5");
  });

  it("asks before closing far above the plan, naming the extra quantity", async () => {
    render(<Finish order={order} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "59" },
    });
    const finishButton = screen.getByTestId(
      "maker-finish-submit",
    ) as HTMLButtonElement;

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
    render(<Finish order={started} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "9" },
    });
    const field = screen.getByTestId("maker-used-tomatoes") as HTMLInputElement;
    expect(field.value).toBe("5");

    fireEvent.change(field, { target: { value: "4" } });
    const finishButton = screen.getByTestId(
      "maker-finish-submit",
    ) as HTMLButtonElement;
    expect(screen.getByTestId("maker-used-warning").textContent).toContain(
      "−1",
    );
    expect(finishButton.disabled).toBe(true);
    expect(
      screen.getByTestId("maker-used-confirm").closest(".overflow-y-auto"),
    ).toBeNull();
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
    render(<Finish order={smoked} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.45" },
    });

    // 1950 g of belly and 35.1 g of salt; the casing has no weight.
    expect(screen.getByTestId("maker-finish-loss")).toHaveTextContent(
      "1.99 kg went in, 1.45 kg came out: a processing loss of 27% (25% expected).",
    );
  });

  it("counts the loss from the ingredients as corrected", () => {
    render(<Finish order={smoked} />);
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
    render(<Finish order={{ ...smoked, expected_loss_pct: null }} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.45" },
    });

    const sentence = screen.getByTestId("maker-finish-loss");
    expect(sentence).toHaveTextContent("a processing loss of 27%.");
    expect(sentence).not.toHaveTextContent("expected");
  });

  it("says a gain where more came out than went in, never a negative loss", () => {
    render(<Finish order={smoked} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "4" },
    });

    const sentence = screen.getByTestId("maker-finish-loss");
    expect(sentence).toHaveTextContent(
      "1.99 kg went in, 4 kg came out: a weight gain of 101.5% (a loss of 25% was expected).",
    );
    expect(sentence).not.toHaveTextContent("-");
  });

  it("asks the expiry date right after the quantity and folds the corrections", () => {
    render(<Finish order={smoked} />);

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

  it("ends the planned hint once when the unit abbreviation ends in a dot", () => {
    render(
      <Finish
        order={{
          ...order,
          planned_qty: "12",
          output_uom_symbol: "pcs",
        }}
      />,
    );

    const hint = screen.getByText(/the plan was/);
    expect(hint).toHaveTextContent("the plan was 12 pcs.");
    expect(hint.textContent).not.toContain("..");
  });

  it("does not ask for a quantity within a quarter of the plan", async () => {
    render(<Finish order={order} />);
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
    render(<Finish order={portionsOrder} />);

    const notice = screen.getByTestId("maker-overproduction-notice");
    expect(notice.textContent).toContain("estimated from the ingredients");
    expect(notice.textContent).toContain("went into this batch");
    // A BOM may leave out water or another ingredient it does not list, so
    // the sentence names the listed ingredients rather than denying that
    // anything more can come out.
    expect(notice.textContent).not.toContain("cannot come out");
    expect(notice.textContent).toContain("may not list everything");
    const finishButton = screen.getByTestId(
      "maker-finish-submit",
    ) as HTMLButtonElement;
    expect(finishButton.disabled).toBe(true);

    fireEvent.click(screen.getByTestId("maker-overproduction-confirm"));
    expect(finishButton.disabled).toBe(false);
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
    render(<Finish order={fromIngredients} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "18.5" },
    });

    const notice = screen.getByTestId("maker-overproduction-notice");
    expect(notice.textContent).toContain("estimated from the ingredients");
    expect(notice.textContent).toContain("went into this batch");
    const finishButton = screen.getByTestId(
      "maker-finish-submit",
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
    render(<Finish order={spent} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "1.5" },
    });
    fireEvent.change(screen.getByTestId("maker-used-pork"), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByTestId("maker-used-confirm"));

    const notice = screen.getByTestId("maker-overproduction-notice");
    expect(notice.textContent).toContain("went into this batch");
    expect(notice.textContent).toContain("1 kg");
    const finish = screen.getByTestId(
      "maker-finish-submit",
    ) as HTMLButtonElement;
    expect(finish.disabled).toBe(true);

    fireEvent.click(screen.getByTestId("maker-overproduction-confirm"));
    expect(finish.disabled).toBe(false);
  });

  it("asks nothing when the output equals the ingredients the finish states as used", () => {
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
    render(<Finish order={spent} />);
    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "0.8" },
    });
    fireEvent.change(screen.getByTestId("maker-used-pork"), {
      target: { value: "0.8" },
    });
    fireEvent.click(screen.getByTestId("maker-used-confirm"));

    expect(screen.queryByTestId("maker-overproduction-notice")).toBeNull();
  });

  it("asks nothing when the portions add up to what went in", () => {
    const portionsOrder = productionOrder({
      planned_qty: "3.3",
      output_uom_symbol: "kg",
      from_ingredients: {
        method: "WEIGHT",
        batches: "1",
        ingredients: [],
        recipe_yield_qty: "3.3",
        put_in_qty: "3.3",
      },
      portions: [
        { id: "p1", qty: "1.1", made_on: "2026-12-01", created_at: "" },
        { id: "p2", qty: "2.2", made_on: "2026-12-02", created_at: "" },
      ],
    });
    render(<Finish order={portionsOrder} />);

    expect(screen.queryByTestId("maker-overproduction-notice")).toBeNull();
  });

  it("asks nothing on an empty field when the estimate is above the listed ingredients", () => {
    const bread = productionOrder({
      planned_qty: "1.89",
      output_uom_symbol: "kg",
      from_ingredients: {
        method: "WEIGHT",
        batches: "1",
        ingredients: [],
        recipe_yield_qty: "1.89",
        put_in_qty: "1",
      },
    });
    render(<Finish order={bread} />);

    expect(
      (screen.getByTestId("maker-finish-actual-qty-input") as HTMLInputElement)
        .value,
    ).toBe("");
    expect(screen.queryByTestId("maker-overproduction-notice")).toBeNull();
  });

  it("asks nothing on an empty field after a used amount drops below the estimate", () => {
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
    render(<Finish order={spent} />);
    fireEvent.change(screen.getByTestId("maker-used-pork"), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByTestId("maker-used-confirm"));

    expect(screen.queryByTestId("maker-overproduction-notice")).toBeNull();
  });
});
