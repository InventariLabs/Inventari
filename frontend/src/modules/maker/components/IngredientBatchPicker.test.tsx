import { addDays } from "date-fns";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/utils";
import { IngredientBatchPicker } from "@/modules/maker/components/IngredientBatchPicker";
import type { BatchChoice } from "@/modules/maker/hooks/useBatchChoice";
import type { IngredientBatchPlan } from "@/modules/maker/types/maker";

const honey: IngredientBatchPlan = {
  template_id: "honey",
  template_name: "Honey",
  uom_symbol: "kg",
  needed: "6",
  removal_strategy: "FEFO",
  plan: [{ lot_id: "early", lot_name: "H-EARLY", quantity: "6" }],
  batches: [
    { lot_id: "early", lot_name: "H-EARLY", available: "10" },
    { lot_id: "late", lot_name: "H-LATE", available: "4" },
  ],
};

/**
 * Black pepper is kept FIFO: an older undated stock record and a newer dated
 * batch, and the run's 60 g draw takes the undated stock first. The batch's
 * best-before is set ahead of today, so the dated stock stays newer stock.
 */
const newestExpiry = addDays(new Date(), 15).toISOString().slice(0, 10);
const newestLot = `P-${newestExpiry}`;
const pepper: IngredientBatchPlan = {
  template_id: "pepper",
  template_name: "Black pepper",
  uom_symbol: "g",
  needed: "60",
  removal_strategy: "FIFO",
  plan: [
    { lot_id: null, lot_name: null, quantity: "47.5" },
    { lot_id: "dated", lot_name: newestLot, quantity: "12.5" },
  ],
  batches: [
    {
      lot_id: "dated",
      lot_name: newestLot,
      expiry_date: newestExpiry,
      available: "100",
    },
  ],
};

function choice(over: Partial<BatchChoice> = {}): BatchChoice {
  return {
    plans: [honey],
    choices: {},
    choose: vi.fn(),
    short: new Set<string>(),
    payload: [],
    isError: false,
    error: null,
    refetch: vi.fn(),
    ...over,
  } as unknown as BatchChoice;
}

describe("IngredientBatchPicker", () => {
  it("shows the batch the run takes by default and every batch on offer", () => {
    render(<IngredientBatchPicker choice={choice()} />);

    const select = screen.getByTestId("maker-batch-select-honey");
    expect(select).toHaveDisplayValue(/H-EARLY/);
    expect(screen.getByRole("option", { name: /H-LATE/ })).toBeInTheDocument();
  });

  it("names the earliest best-before first for a FEFO ingredient", () => {
    render(<IngredientBatchPicker choice={choice()} />);

    expect(screen.getByTestId("maker-batch-select-honey")).toHaveDisplayValue(
      /earliest expiry first/i,
    );
  });

  it("names the oldest stock first for a FIFO ingredient, never the nearest best-before", () => {
    render(<IngredientBatchPicker choice={choice({ plans: [pepper] })} />);

    const select = screen.getByTestId("maker-batch-select-pepper");
    expect(select).toHaveDisplayValue(/oldest received first/i);
    expect(select).not.toHaveDisplayValue(/expiry|expires/i);
    expect(
      screen.getByTestId("maker-ingredient-batches"),
    ).not.toHaveTextContent(/expires first/i);
  });

  it("chooses the batch whose label is scanned", () => {
    const state = choice();
    render(<IngredientBatchPicker choice={state} />);

    const scan = screen.getByTestId("maker-batch-scan-input");
    fireEvent.change(scan, { target: { value: "H-LATE" } });
    fireEvent.keyDown(scan, { key: "Enter" });

    expect(state.choose).toHaveBeenCalledWith("honey", "late");
  });

  it("says when a scanned code is no batch of these ingredients", () => {
    render(<IngredientBatchPicker choice={choice()} />);

    const scan = screen.getByTestId("maker-batch-scan-input");
    fireEvent.change(scan, { target: { value: "X-9" } });
    fireEvent.keyDown(scan, { key: "Enter" });

    expect(
      screen.getByText(/no ingredient here has a batch X-9/i),
    ).toBeInTheDocument();
  });

  it("warns when the chosen batch has less than the run needs", () => {
    render(
      <IngredientBatchPicker
        choice={choice({
          choices: { honey: "late" },
          short: new Set(["honey"]),
        })}
      />,
    );

    expect(
      screen.getByText("This batch has less free than needed."),
    ).toBeInTheDocument();
  });

  it("shows nothing for a run none of whose ingredients is kept in batches", () => {
    render(
      <IngredientBatchPicker
        choice={choice({ plans: [{ ...honey, batches: [], plan: [] }] })}
      />,
    );

    expect(screen.queryByTestId("maker-ingredient-batches")).toBeNull();
  });
});
