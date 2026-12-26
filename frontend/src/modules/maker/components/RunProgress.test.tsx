import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, renderHook } from "@testing-library/react";
import { addDays, format } from "date-fns";
import { RunPortions } from "./RunPortions";
import { RunSteps } from "./RunSteps";
import { ProductionStatusBadge } from "./ProductionStatusBadge";
import { signInWith } from "@/test/auth";
import { formatDate, formatLocale, todayIso } from "@/utils/formatters";
import { useFormGuardStore } from "@/store/formGuardStore";
import type { ProductionOrder } from "@/modules/maker/types/maker";
import { mockResizableViewport } from "@/test/viewport";
import { useRecordOnPhone } from "@/hooks/useRecordOnPhone";

const mocks = vi.hoisted(() => ({
  addPortion: vi.fn(),
  tickStep: vi.fn(),
}));

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useAddPortion: () => ({ mutate: mocks.addPortion, isPending: false }),
  useTickStep: () => ({ mutate: mocks.tickStep, isPending: false }),
}));

vi.mock("@/hooks/useActiveProfile", () => ({
  useActiveProfile: () => null,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const order = (over: Partial<ProductionOrder> = {}): ProductionOrder =>
  ({
    id: "ord-1",
    status: "IN_PROGRESS",
    planned_qty: "10",
    output_uom_symbol: "L",
    portions: [],
    steps: [],
    ...over,
  }) as unknown as ProductionOrder;

beforeEach(() => {
  vi.clearAllMocks();
  signInWith(["maker:read", "maker:write", "items:write"]);
});

describe("RunPortions", () => {
  afterEach(() => useFormGuardStore.getState().setDirtyForm(null));

  it("asks before a navigation throws away a typed portion", () => {
    const { unmount } = render(<RunPortions order={order()} canWrite />);
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();

    fireEvent.change(screen.getByTestId("maker-portion-qty-input"), {
      target: { value: "2.5" },
    });
    expect(useFormGuardStore.getState().dirtyForm).toBe("The batch");

    unmount();
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();
  });

  it("starts the form over after a saved portion, so a past day asks nothing on exit", () => {
    mocks.addPortion.mockImplementationOnce((_data, options) =>
      options?.onSuccess?.(),
    );
    render(<RunPortions order={order()} canWrite />);
    fireEvent.change(screen.getByTestId("maker-portion-qty-input"), {
      target: { value: "2" },
    });

    const backday = addDays(new Date(), -1);
    fireEvent.click(screen.getByRole("combobox", { name: "Day" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: new Intl.DateTimeFormat(formatLocale(), {
          dateStyle: "long",
        }).format(backday),
      }),
    );
    expect(useFormGuardStore.getState().dirtyForm).toBe("The batch");

    fireEvent.click(screen.getByTestId("maker-portion-add-button"));

    expect(useFormGuardStore.getState().dirtyForm).toBeNull();
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
    expect(screen.getByRole("combobox", { name: "Day" })).toHaveTextContent(
      formatDate(todayIso()),
    );
    expect(mocks.addPortion.mock.calls[0][0].data.made_on).toBe(
      format(backday, "yyyy-MM-dd"),
    );
  });

  it("says no output has been added yet", () => {
    render(<RunPortions order={order()} canWrite />);
    expect(screen.getByText(/no output has been added/i)).toBeTruthy();
  });

  it("lists each portion with its day and batch", () => {
    render(
      <RunPortions
        order={order({
          portions: [
            {
              id: "p1",
              qty: "3",
              made_on: "2026-11-10",
              lot_name: "B1",
              created_at: "2026-11-10T10:00:00Z",
            },
          ],
        })}
        canWrite
      />,
    );
    expect(screen.getByText(/B1/)).toBeTruthy();
  });

  it("sends the portion with its batch and keeps the Add button off until there is a quantity", () => {
    render(<RunPortions order={order()} canWrite />);
    const add = screen.getByTestId("maker-portion-add-button");
    expect((add as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByTestId("maker-portion-qty-input"), {
      target: { value: "2.5" },
    });
    fireEvent.change(screen.getByTestId("maker-portion-lot-input"), {
      target: { value: " B2 " },
    });
    fireEvent.click(add);

    expect(mocks.addPortion).toHaveBeenCalledTimes(1);
    expect(mocks.addPortion.mock.calls[0][0]).toEqual({
      orderId: "ord-1",
      data: {
        qty: "2.5",
        made_on: todayIso(),
        output_lot_name: "B2",
        best_before: undefined,
      },
    });
  });

  it("warns before a portion joins a held batch, and waits for a tick", () => {
    render(
      <RunPortions
        order={order({
          output_lot_name: "Słoiki 400 g",
          held_batches: [
            {
              lot_id: "lot-1",
              lot_name: "Słoiki 400 g",
              status: "quarantined",
              status_reason: "one lid did not seal",
            },
          ],
        })}
        canWrite
      />,
    );
    fireEvent.change(screen.getByTestId("maker-portion-qty-input"), {
      target: { value: "2.5" },
    });

    expect(screen.getByTestId("maker-portion-held-batch")).toHaveTextContent(
      "Słoiki 400 g — On hold: one lid did not seal",
    );
    const add = screen.getByTestId(
      "maker-portion-add-button",
    ) as HTMLButtonElement;
    expect(add.disabled).toBe(true);

    fireEvent.click(screen.getByTestId("maker-portion-held-confirm"));

    expect(add.disabled).toBe(false);
    fireEvent.click(add);
    expect(mocks.addPortion).toHaveBeenCalledTimes(1);
  });

  it("recognises a held batch typed by name on the portion form", () => {
    render(
      <RunPortions
        order={order({
          held_batches: [
            {
              lot_id: "lot-1",
              lot_name: "Słoiki 400 g",
              status: "quarantined",
            },
          ],
        })}
        canWrite
      />,
    );
    fireEvent.change(screen.getByTestId("maker-portion-qty-input"), {
      target: { value: "2.5" },
    });
    fireEvent.change(screen.getByTestId("maker-portion-lot-input"), {
      target: { value: "Słoiki 400 g" },
    });

    expect(screen.getByTestId("maker-portion-held-batch")).toBeTruthy();
    const add = screen.getByTestId(
      "maker-portion-add-button",
    ) as HTMLButtonElement;
    expect(add.disabled).toBe(true);

    fireEvent.change(screen.getByTestId("maker-portion-lot-input"), {
      target: { value: "Słoiki 400 g — nowa" },
    });
    expect(screen.queryByTestId("maker-portion-held-batch")).toBeNull();
    expect(add.disabled).toBe(false);
  });

  it("dates the portion from the product's shelf life when no date is typed", () => {
    render(<RunPortions order={order({ shelf_life_days: 30 })} canWrite />);
    fireEvent.change(screen.getByTestId("maker-portion-qty-input"), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByTestId("maker-portion-add-button"));

    expect(mocks.addPortion.mock.calls[0][0].data.best_before).toBe(
      format(addDays(new Date(), 30), "yyyy-MM-dd"),
    );
  });

  it("offers no form to someone who cannot write", () => {
    render(<RunPortions order={order()} canWrite={false} />);
    expect(screen.queryByTestId("maker-portion-add-button")).toBeNull();
  });
});

describe("RunSteps", () => {
  const steps = [
    { text: "Rack", minutes: null, done_on: null },
    { text: "Filter", minutes: null, done_on: "2026-11-11" },
  ];

  it("ticks a step with today's day and clears it with null", () => {
    render(<RunSteps order={order({ steps })} canWrite />);

    fireEvent.click(screen.getByTestId("maker-step-0-checkbox"));
    expect(mocks.tickStep.mock.calls[0][0]).toEqual({
      orderId: "ord-1",
      index: 0,
      doneOn: todayIso(),
    });

    fireEvent.click(screen.getByTestId("maker-step-1-checkbox"));
    expect(mocks.tickStep.mock.calls[1][0]).toEqual({
      orderId: "ord-1",
      index: 1,
      doneOn: null,
    });
  });

  it("shows a step written in Markdown formatted, and names its box by the words", () => {
    render(
      <RunSteps
        order={order({
          steps: [
            {
              text: "**Rack** into a clean carboy",
              minutes: null,
              done_on: null,
            },
          ],
        })}
        canWrite
      />,
    );
    expect(screen.getByText("Rack").tagName).toBe("STRONG");
    expect(
      screen.getByRole("checkbox", { name: "Rack into a clean carboy" }),
    ).toBeTruthy();
  });

  it("renders nothing for a formula with no steps", () => {
    const { container } = render(<RunSteps order={order()} canWrite />);
    expect(container.firstChild).toBeNull();
  });

  it("does not let a reader without write access tick", () => {
    render(<RunSteps order={order({ steps })} canWrite={false} />);
    expect(
      (screen.getByTestId("maker-step-0-checkbox") as HTMLInputElement)
        .disabled,
    ).toBe(true);
  });
});

describe("ProductionStatusBadge", () => {
  it("names a run in progress in its own words, not the raw status", () => {
    render(<ProductionStatusBadge status="IN_PROGRESS" />);
    expect(screen.getByText("In progress")).toBeTruthy();
  });
});

describe("RunPortions — an account without items:write", () => {
  it("shows the portions but not the form that adds one", () => {
    signInWith(["maker:read", "maker:write"]);
    render(<RunPortions order={order()} canWrite />);
    expect(screen.getByText("Output so far")).toBeInTheDocument();
    expect(screen.queryByTestId("maker-portion-add-button")).toBeNull();
  });
});

describe("a portion typed when the phone is turned", () => {
  afterEach(() => useFormGuardStore.getState().setDirtyForm(null));

  it("keeps the screen's shape", () => {
    const resize = mockResizableViewport();
    render(<RunPortions order={order()} canWrite />);
    const layout = renderHook(() => useRecordOnPhone());
    fireEvent.change(screen.getByTestId("maker-portion-qty-input"), {
      target: { value: "2.5" },
    });

    resize(true);

    expect(layout.result.current).toBe(false);
  });
});
