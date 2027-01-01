import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import i18n from "@/i18n/config";
import { CompleteRunDialog } from "./CompleteRunDialog";
import { useCompleteRun } from "@/modules/maker/hooks/useCompleteRun";
import { productionOrder } from "@/test/factories/maker";
import type {
  ConsumptionRule,
  ProductionOrder,
} from "@/modules/maker/types/maker";

const mocks = vi.hoisted(() => ({
  complete: vi.fn(),
  plans: [
    {
      template_id: "tomatoes",
      template_name: "Tomatoes",
      uom_symbol: "kg",
      needed: "5.0000",
      plan: [{ lot_id: "t-1", lot_name: "T-1", quantity: "5" }],
      batches: [{ lot_id: "t-1", lot_name: "T-1", available: "10" }],
    },
    {
      template_id: "salt",
      template_name: "Salt",
      uom_symbol: "kg",
      needed: "0.1000",
      plan: [],
      batches: [],
    },
  ],
}));

vi.mock("@/modules/maker/hooks/useBatchChoice", () => ({
  useBatchChoice: () => ({
    plans: mocks.plans,
    choices: {},
    choose: vi.fn(),
    short: new Set<string>(),
    payload: [{ template_id: "tomatoes", lot_id: "t-1", quantity: "5" }],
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

function orderWith(rule: ConsumptionRule): ProductionOrder {
  return productionOrder({
    planned_qty: "8",
    output_uom_symbol: "pcs",
    consumption_rule: rule,
  });
}

function Harness({ order }: { order: ProductionOrder }) {
  const run = useCompleteRun(order);
  return (
    <>
      <button onClick={() => run.setShowConfirm(true)}>open</button>
      <CompleteRunDialog order={order} run={run} bomIsEmpty={false} />
    </>
  );
}

function openDialog(rule: ConsumptionRule) {
  render(
    <MemoryRouter>
      <Harness order={orderWith(rule)} />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText("open"));
  // What came out is always asked: the plan is never taken in its place.
  fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
    target: { value: "10" },
  });
  return within(screen.getByRole("alertdialog")).getByRole("button", {
    name: "Finish batch",
  }) as HTMLButtonElement;
}

function field(templateId: string): HTMLInputElement {
  return screen.getByTestId(`maker-used-${templateId}`) as HTMLInputElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.complete.mockResolvedValue({});
});

describe("closing a draft with what each ingredient really used", () => {
  it("lists every ingredient at what the run takes and sends nothing untouched", async () => {
    const complete = openDialog("WARN");

    expect(field("tomatoes").value).toBe("5");
    expect(field("salt").value).toBe("100");
    await act(async () => {
      fireEvent.click(complete);
    });

    const data = mocks.complete.mock.calls[0][0].data;
    expect(data.used).toBeUndefined();
    // The default draw still names its batch when nothing changed.
    expect(data.ingredient_lots).toEqual([
      { template_id: "tomatoes", lot_id: "t-1", quantity: "5" },
    ]);
  });

  it("puts the amounts right under what came out, ahead of the fields that have a default", () => {
    openDialog("WARN");

    const used = screen.getByTestId("maker-used-ingredients");
    const follows = (a: Node, b: Node) =>
      a.compareDocumentPosition(b) === Node.DOCUMENT_POSITION_FOLLOWING;

    expect(
      follows(screen.getByTestId("maker-complete-actual-qty-input"), used),
    ).toBe(true);
    expect(
      follows(used, document.getElementById("maker-complete-made-on")!),
    ).toBe(true);
  });

  it("warns with the line and amount, and closes once the person ticks it", async () => {
    const complete = openDialog("WARN");

    fireEvent.change(field("tomatoes"), { target: { value: "6" } });

    const warning = screen.getByTestId("maker-used-warning");
    expect(warning.textContent).toContain("Tomatoes");
    expect(warning.textContent).toContain("+1");
    expect(warning.textContent).not.toContain("Salt");
    expect(complete.disabled).toBe(true);

    // Outside the fields' scroll layer, so never out of view while the
    // button beside it is disabled.
    expect(
      screen.getByTestId("maker-used-confirm").closest(".overflow-y-auto"),
    ).toBeNull();
    fireEvent.click(screen.getByTestId("maker-used-confirm"));
    expect(complete.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(complete);
    });

    const data = mocks.complete.mock.calls[0][0].data;
    expect(data.used).toEqual([{ template_id: "tomatoes", qty: "6.0000" }]);
    expect(data.confirm_difference).toBe(true);
    // The draw planned for 5 kg is not what 6 kg takes: the removal order
    // takes it instead of a choice that does not add up to 6 kg.
    expect(data.ingredient_lots).toBeUndefined();
  });

  it("asks again when another number is typed after the tick", () => {
    const complete = openDialog("WARN");
    fireEvent.change(field("tomatoes"), { target: { value: "6" } });
    fireEvent.click(screen.getByTestId("maker-used-confirm"));

    fireEvent.change(field("tomatoes"), { target: { value: "7" } });

    expect(complete.disabled).toBe(true);
  });

  it("writes and reads the decimal comma of a Polish reader", async () => {
    await act(() => i18n.changeLanguage("pl"));
    try {
      render(
        <MemoryRouter>
          <Harness order={orderWith("ALLOW")} />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByText("open"));
      const output = screen.getByTestId("maker-complete-actual-qty-input");
      fireEvent.change(output, { target: { value: "1,3" } });
      fireEvent.change(field("tomatoes"), { target: { value: "5,5" } });

      expect(output).toHaveValue("1,3");
      expect(field("tomatoes").value).toBe("5,5");
      await act(async () => {
        const buttons = within(screen.getByRole("alertdialog")).getAllByRole(
          "button",
        );
        fireEvent.click(buttons[buttons.length - 1]);
      });

      expect(mocks.complete.mock.calls[0][0].data).toMatchObject({
        actual_qty: "1.3",
        used: [{ template_id: "tomatoes", qty: "5.5000" }],
      });
    } finally {
      await act(() => i18n.changeLanguage("en"));
    }
  });

  it("takes a difference without asking when the BOM allows it", async () => {
    const complete = openDialog("ALLOW");

    fireEvent.change(field("salt"), { target: { value: "200" } });

    expect(screen.queryByTestId("maker-used-warning")).toBeNull();
    expect(complete.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(complete);
    });
    expect(mocks.complete.mock.calls[0][0].data.used).toEqual([
      { template_id: "salt", qty: "0.2000" },
    ]);
  });

  it("shows the quantities without a field when the BOM refuses differences", () => {
    openDialog("BLOCK");

    const section = screen.getByTestId("maker-used-ingredients");
    expect(screen.queryByTestId("maker-used-tomatoes")).toBeNull();
    expect(section.textContent).toContain("Tomatoes: 5\u00a0kg");
  });

  it("holds the button while a field is empty", () => {
    const complete = openDialog("ALLOW");

    fireEvent.change(field("salt"), { target: { value: "" } });

    expect(complete.disabled).toBe(true);
    expect(screen.getByText("Enter a quantity of 0 or more.")).toBeTruthy();
  });
});
