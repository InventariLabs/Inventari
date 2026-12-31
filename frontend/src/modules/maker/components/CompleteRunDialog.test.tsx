import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { CompleteRunDialog } from "./CompleteRunDialog";
import { useCompleteRun } from "@/modules/maker/hooks/useCompleteRun";
import type { ProductionOrder } from "@/modules/maker/types/maker";
import { keepsUntil } from "@/module-sdk";
import { todayIso } from "@/utils/formatters";

const mocks = vi.hoisted(() => ({ complete: vi.fn() }));

vi.mock("@/modules/maker/hooks/useBatchChoice", () => ({
  useBatchChoice: () => ({
    plans: [],
    choices: {},
    choose: vi.fn(),
    short: new Set<string>(),
    payload: [],
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useCompleteProduction: () => ({
    mutateAsync: mocks.complete,
    isPending: false,
  }),
}));

vi.mock("@/hooks/useActiveProfile", () => ({
  useActiveProfile: () => null,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const order = {
  id: "ord-1",
  status: "DRAFT",
  planned_qty: "10",
  output_uom_symbol: "L",
} as unknown as ProductionOrder;

/** The dialog wired to the hook the order page wires it to. */
function Harness({ of }: { of: ProductionOrder }) {
  const run = useCompleteRun(of);
  return (
    <>
      <button onClick={() => run.setShowConfirm(true)}>open</button>
      <CompleteRunDialog order={of} run={run} bomIsEmpty={false} />
    </>
  );
}

function openDialog(of: ProductionOrder = order) {
  render(
    <MemoryRouter>
      <Harness of={of} />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText("open"));
}

const completeButton = () =>
  within(screen.getByRole("alertdialog")).getByRole("button", {
    name: "Finish batch",
  });

describe("closing a run asks what it needs", () => {
  it("asks how much came out and never takes the plan for it", () => {
    openDialog();

    const qty = screen.getByTestId("maker-complete-actual-qty-input");
    expect(qty).not.toHaveAttribute("placeholder");
    expect(screen.getByText(/the plan was 10 L/)).toBeInTheDocument();
    expect(completeButton()).toBeDisabled();

    fireEvent.change(qty, { target: { value: "0" } });
    expect(completeButton()).toBeDisabled();
    fireEvent.change(qty, { target: { value: "9.5" } });
    expect(completeButton()).toBeEnabled();
  });

  it("marks how much came out as required and names it while empty", () => {
    openDialog();

    const qty = screen.getByTestId("maker-complete-actual-qty-input");
    expect(qty).toHaveAttribute("aria-required", "true");
    expect(completeButton()).toHaveAccessibleDescription(/^Fill in: /);

    fireEvent.change(qty, { target: { value: "9.5" } });
    expect(screen.queryByText(/^Fill in:/)).not.toBeInTheDocument();
  });

  it.each(["0", "-3", "abc"])(
    "says a typed %s is not above zero instead of asking to fill it in",
    (typed) => {
      openDialog();
      const qty = screen.getByTestId("maker-complete-actual-qty-input");

      fireEvent.change(qty, { target: { value: typed } });

      expect(completeButton()).toBeDisabled();
      // The unit printed in the field is read with it.
      expect(qty).toHaveAccessibleDescription(
        "L Enter a quantity greater than zero.",
      );
      expect(screen.queryByText(/^Fill in:/)).not.toBeInTheDocument();
    },
  );

  it("ends the planned hint once when the unit abbreviation ends in a dot", () => {
    openDialog({
      ...order,
      planned_qty: "12",
      output_uom_symbol: "pcs",
    } as ProductionOrder);

    const hint = screen.getByText(/the plan was/);
    expect(hint).toHaveTextContent("the plan was 12 pcs.");
    expect(hint.textContent).not.toContain("..");
  });

  it("calls the goods' batch by a name the run does not already wear", () => {
    openDialog();

    expect(screen.getByLabelText("Label number")).toBe(
      screen.getByTestId("maker-complete-batch"),
    );
  });

  it("opens on the run's batch and sends it", async () => {
    openDialog({ ...order, output_lot_name: "Barn smoke" } as ProductionOrder);

    expect(screen.getByTestId("maker-complete-batch")).toHaveValue(
      "Barn smoke",
    );
    fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
      target: { value: "9" },
    });
    await act(async () => {
      fireEvent.click(completeButton());
    });

    expect(mocks.complete.mock.calls[0][0].data.output_lot_name).toBe(
      "Barn smoke",
    );
  });

  it("warns about a held batch the draft was planned with and waits for a tick", () => {
    openDialog({
      ...order,
      output_lot_name: "Słoiki 400 g",
      held_batches: [
        {
          lot_id: "lot-1",
          lot_name: "Słoiki 400 g",
          status: "quarantined",
          status_reason: "one lid did not seal",
        },
      ],
    } as ProductionOrder);
    fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
      target: { value: "9" },
    });

    const notice = screen.getByTestId("maker-complete-held-batch");
    expect(notice).toHaveTextContent("Słoiki 400 g");
    expect(notice).toHaveTextContent("On hold");
    expect(notice).toHaveTextContent("one lid did not seal");
    expect(completeButton()).toBeDisabled();

    expect(notice.closest(".overflow-y-auto")).toBeNull();
    fireEvent.click(screen.getByTestId("maker-complete-held-confirm"));
    expect(completeButton()).toBeEnabled();
  });

  it("recognises a held batch of the product typed by name", () => {
    openDialog({
      ...order,
      held_batches: [
        {
          lot_id: "lot-1",
          lot_name: "Słoiki 400 g",
          status: "quarantined",
        },
      ],
    } as ProductionOrder);
    fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
      target: { value: "9" },
    });
    fireEvent.change(screen.getByTestId("maker-complete-batch"), {
      target: { value: "Słoiki 400 g" },
    });

    expect(screen.getByTestId("maker-complete-held-batch")).toHaveTextContent(
      "Słoiki 400 g",
    );
    expect(completeButton()).toBeDisabled();

    fireEvent.change(screen.getByTestId("maker-complete-batch"), {
      target: { value: "Słoiki 400 g — nowa" },
    });
    expect(screen.queryByTestId("maker-complete-held-batch")).toBeNull();
    expect(completeButton()).toBeEnabled();
  });

  it("says how a batch nobody names is named", () => {
    openDialog();

    expect(screen.getByTestId("maker-complete-batch")).toHaveValue("");
    expect(
      screen.getByText(/the number is the day it was made, such as \d{8}-1/),
    ).toBeInTheDocument();
  });

  it("offers keeping times in days, counted from the day made", async () => {
    openDialog({ ...order, shelf_life_days: 10 } as ProductionOrder);

    const shortcuts = within(screen.getByRole("group", { name: "Keeps for" }));
    // The product's own ten days sit among the shortcuts, and are proposed.
    expect(
      shortcuts.getAllByRole("button").map((each) => each.textContent),
    ).toEqual(["3 days", "7 days", "10 days", "14 days", "30 days"]);
    expect(shortcuts.getByRole("button", { name: "10 days" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(shortcuts.getByRole("button", { name: "7 days" }));
    fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
      target: { value: "9" },
    });
    await act(async () => {
      fireEvent.click(completeButton());
    });

    expect(mocks.complete.mock.calls[0][0].data.best_before).toBe(
      keepsUntil(7, todayIso()),
    );
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.complete.mockResolvedValue({});
});

describe("CompleteRunDialog overproduction", () => {
  it("asks before closing far above the plan, then lets the run close", async () => {
    openDialog();
    fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
      target: { value: "59" },
    });
    const dialog = screen.getByRole("alertdialog");
    const complete = within(dialog).getByRole("button", {
      name: "Finish batch",
    }) as HTMLButtonElement;

    const notice = screen.getByTestId("maker-overproduction-notice");
    expect(notice.textContent).toContain("49");
    expect(complete.disabled).toBe(true);

    fireEvent.click(screen.getByTestId("maker-overproduction-confirm"));
    expect(complete.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(complete);
    });
    expect(mocks.complete.mock.calls[0][0].data.actual_qty).toBe("59");
  });

  it("reopens with an empty quantity and no question after a cancel", () => {
    openDialog();
    fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
      target: { value: "59" },
    });
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Cancel",
      }),
    );
    fireEvent.click(screen.getByText("open"));

    expect(
      (
        screen.getByTestId(
          "maker-complete-actual-qty-input",
        ) as HTMLInputElement
      ).value,
    ).toBe("");
    expect(screen.queryByTestId("maker-overproduction-notice")).toBeNull();
  });

  it("reopens with an empty quantity and no question after a refusal", async () => {
    // A refusal closes the dialog without the Cancel handler, so only the
    // clearing done at every opening can leave the quantity empty.
    mocks.complete.mockRejectedValueOnce({
      response: {
        data: { detail: { error: "insufficient_stock", shortages: [] } },
      },
    });
    openDialog();
    fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
      target: { value: "59" },
    });
    fireEvent.click(screen.getByTestId("maker-overproduction-confirm"));
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Finish batch",
        }),
      );
    });
    expect(mocks.complete).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();

    fireEvent.click(screen.getByText("open"));

    expect(
      (
        screen.getByTestId(
          "maker-complete-actual-qty-input",
        ) as HTMLInputElement
      ).value,
    ).toBe("");
    expect(screen.queryByTestId("maker-overproduction-notice")).toBeNull();
  });
});
