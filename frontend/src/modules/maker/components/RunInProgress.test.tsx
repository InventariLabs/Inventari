import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ProductionOrder } from "@/modules/maker/types/maker";
import { QueryWrapper } from "@/test/queryWrapper";
import { toast } from "sonner";
import { RunInProgress } from "./RunInProgress";
import { signInWith } from "@/test/auth";
import { productionOrder, productionOrderLine } from "@/test/factories/maker";

const mocks = vi.hoisted(() => ({ tick: vi.fn() }));

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useTickStep: () => ({ mutate: mocks.tick, isPending: false }),
  useFinishProduction: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/shared/hooks/useUoms")>()),
  useUoms: () => ({ data: [] }),
}));
vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const cured = {
  text: "Cure in the fridge",
  minutes: null,
  wait_minutes: "10080",
  done_on: "2026-03-02",
};
const smoked = {
  text: "Smoke",
  minutes: "60",
  wait_minutes: "240",
  done_on: null,
};
const dried = {
  text: "Dry",
  minutes: null,
  wait_minutes: "14400",
  done_on: null,
};

type Step = typeof smoked | typeof cured | typeof dried;

const run = (steps: Step[]) =>
  productionOrder({ status: "IN_PROGRESS", started_on: "2026-03-02", steps });

function renderRun(
  steps: Step[] = [cured, smoked, dried],
  canWrite = true,
  over: Partial<ProductionOrder> = {},
) {
  return render(
    <QueryWrapper>
      <MemoryRouter>
        <RunInProgress order={{ ...run(steps), ...over }} canWrite={canWrite} />
      </MemoryRouter>
    </QueryWrapper>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 2, 10, 18, 20));
  signInWith(["maker:read", "maker:write", "items:write"]);
});
afterEach(() => vi.useRealTimers());

describe("a run under way, step by step", () => {
  it("opens the first step not done, and says how long the later ones take", () => {
    renderRun();

    expect(screen.getByTestId("maker-step-card")).toHaveTextContent("Smoke");
    expect(screen.getByTestId("maker-step-2")).toHaveTextContent("10 days");
    expect(screen.getByTestId("maker-step-0")).toHaveTextContent(
      /Waited 7 days, until .*Mar 9/,
    );
  });

  it("shows the step at work formatted, as the recipe wrote it", () => {
    renderRun([{ ...cured, done_on: null, text: "**Cure** in the fridge" }]);

    expect(
      within(screen.getByTestId("maker-step-card")).getByText("Cure").tagName,
    ).toBe("STRONG");
  });

  it("records when a step was done and what the run weighed then", () => {
    renderRun();

    fireEvent.change(screen.getByTestId("maker-step-1-weight"), {
      target: { value: "4.35" },
    });
    fireEvent.click(screen.getByTestId("maker-step-1-done"));

    expect(mocks.tick).toHaveBeenCalledWith(
      {
        orderId: "ord-1",
        index: 1,
        step: { done_on: "2026-03-10", done_time: "18:20", weight_g: "4350" },
      },
      expect.anything(),
    );
  });

  it("asks for no weight from someone who does not weigh", () => {
    renderRun();

    fireEvent.click(screen.getByTestId("maker-step-1-done"));

    expect(mocks.tick.mock.calls[0][0].step.weight_g).toBeNull();
  });

  it("takes a done step back from the step itself", () => {
    renderRun();

    fireEvent.click(screen.getByTestId("maker-step-0-open"));
    fireEvent.click(screen.getByTestId("maker-step-0-undo"));

    expect(mocks.tick).toHaveBeenCalledWith(
      { orderId: "ord-1", index: 0, step: { done_on: null } },
      expect.anything(),
    );
  });

  it("names what went in without a weight or a cost, wherever it adds up", () => {
    renderRun([cured], true, {
      planned_qty: "10",
      output_uom_symbol: "kg",
      output_grams_per_unit: "1000",
      lines: [
        productionOrderLine({
          child_template_name: "Flour",
          consumed_qty: "6.1",
          unit_cost_snapshot: "2",
          grams_per_unit: "1000",
        }),
        productionOrderLine({
          id: "line-2",
          child_template_id: "tpl-water",
          child_template_name: "Water",
          consumed_qty: "3.4",
          unit: "l",
          grams_per_unit: null,
        }),
      ],
    });
    const leftOut = "Without weight, so not counted: Water.";

    const weighed = screen.getByTestId("maker-step-weigh");
    expect(weighed).toHaveTextContent("6.1 kg");
    expect(weighed).toHaveTextContent(leftOut);
    expect(
      screen.getByTestId("maker-run-weights").parentElement,
    ).toHaveTextContent(leftOut);
    const gap = screen.getByText(/missing from this total/);
    expect(gap).toHaveTextContent("1 ingredient has no recorded cost");
    expect(gap).not.toHaveTextContent("drawn from stock");

    fireEvent.change(screen.getByTestId("maker-finish-actual-qty-input"), {
      target: { value: "9" },
    });
    expect(screen.getByTestId("maker-finish-loss")).toHaveTextContent(leftOut);
  });

  it("says why a step was not saved", () => {
    mocks.tick.mockImplementationOnce((_vars, options) =>
      options.onError(new Error("offline")),
    );
    renderRun();

    fireEvent.click(screen.getByTestId("maker-step-1-done"));

    expect(toast.error).toHaveBeenCalled();
  });

  it("shows the steps without their forms to someone who cannot write", () => {
    signInWith(["maker:read"]);
    renderRun([cured, smoked], false);

    expect(screen.getByTestId("maker-step-card")).toHaveTextContent("Smoke");
    expect(screen.queryByTestId("maker-step-1-done")).toBeNull();
    expect(screen.queryByTestId("maker-step-0-open")).toBeNull();
    expect(screen.queryByTestId("maker-finish-open")).toBeNull();
  });

  it("opens the weighing of what came out once every step is done", () => {
    renderRun([cured]);

    expect(screen.getByTestId("maker-finish-card")).toBeInTheDocument();
  });
});
