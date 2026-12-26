import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  renderHook,
} from "@testing-library/react";
import i18n from "@/i18n/config";
import { ExpectedLossEditor } from "./ExpectedLossEditor";
import { makerRecipe } from "@/test/factories/maker";
import { mockResizableViewport } from "@/test/viewport";
import { useRecordOnPhone } from "@/hooks/useRecordOnPhone";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  openDrafts: 0 as number | null,
}));

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useUpdateMakerRecipe: () => ({ mutateAsync: mocks.update, isPending: false }),
}));

vi.mock("@/modules/maker/hooks/useOpenDraftsOfRecipe", () => ({
  useOpenDraftsOfRecipe: () => mocks.openDrafts,
  openDraftsSentence: () => "Two open drafts keep their planned amount.",
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

beforeEach(() => {
  mocks.update.mockReset().mockResolvedValue({});
  mocks.openDrafts = 0;
});

const weighed = (over: Parameters<typeof makerRecipe>[0] = {}) =>
  makerRecipe({ batch_weight_g: "1018.00", ...over });

describe("the expected processing loss of a recipe", () => {
  it("says the loss stated", () => {
    render(
      <ExpectedLossEditor recipe={weighed({ expected_loss_pct: "25.00" })} />,
    );

    expect(
      screen.getByText("Processing loss: 25% expected"),
    ).toBeInTheDocument();
  });

  it("says the loss the yield implies while none is stated", () => {
    render(
      <ExpectedLossEditor recipe={weighed({ implied_loss_pct: "21.41" })} />,
    );

    expect(
      screen.getByText("Processing loss from the yield: 21.4%"),
    ).toBeInTheDocument();
  });

  it("says a gain where the yield outweighs the batch", () => {
    render(
      <ExpectedLossEditor recipe={weighed({ implied_loss_pct: "-900.00" })} />,
    );

    expect(
      screen.getByText("Weight gain from the yield: 900%"),
    ).toBeInTheDocument();
  });

  it("shows nothing for a recipe nothing weighs", () => {
    const { container } = render(
      <ExpectedLossEditor recipe={makerRecipe({ batch_weight_g: null })} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("states a loss, saying what a batch weighs", async () => {
    render(<ExpectedLossEditor recipe={weighed()} />);

    fireEvent.click(screen.getByTestId("maker-expected-loss-edit"));
    expect(screen.getByText(/a batch of 1\.02 kg loses/)).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("maker-expected-loss-input"), {
      target: { value: "25" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-expected-loss-save"));
    });

    expect(mocks.update).toHaveBeenCalledWith({
      recipeId: "rec-1",
      data: { expected_loss_pct: "25" },
    });
  });

  it("writes and reads the decimal comma of a Polish reader", async () => {
    await act(() => i18n.changeLanguage("pl"));
    try {
      render(
        <ExpectedLossEditor recipe={weighed({ expected_loss_pct: "12.50" })} />,
      );

      fireEvent.click(screen.getByTestId("maker-expected-loss-edit"));
      const field = screen.getByTestId("maker-expected-loss-input");
      expect(field).toHaveValue("12,5");
      fireEvent.change(field, { target: { value: "13,5" } });
      await act(async () => {
        fireEvent.click(screen.getByTestId("maker-expected-loss-save"));
      });

      expect(mocks.update).toHaveBeenCalledWith({
        recipeId: "rec-1",
        data: { expected_loss_pct: "13.5" },
      });
    } finally {
      await act(() => i18n.changeLanguage("en"));
    }
  });

  it("names what the batch's weight leaves out", () => {
    render(
      <ExpectedLossEditor
        recipe={weighed({ loss_leaves_out: ["Pork casing"] })}
      />,
    );

    fireEvent.click(screen.getByTestId("maker-expected-loss-edit"));

    expect(
      screen.getByText(/Without weight, so not counted: Pork casing\./),
    ).toBeInTheDocument();
  });

  it("takes the loss back when emptied", async () => {
    render(
      <ExpectedLossEditor recipe={weighed({ expected_loss_pct: "25" })} />,
    );

    fireEvent.click(screen.getByTestId("maker-expected-loss-edit"));
    fireEvent.change(screen.getByTestId("maker-expected-loss-input"), {
      target: { value: "" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-expected-loss-save"));
    });

    expect(mocks.update).toHaveBeenCalledWith({
      recipeId: "rec-1",
      data: { expected_loss_pct: null },
    });
  });

  it("refuses a loss of a hundred percent or more", async () => {
    render(<ExpectedLossEditor recipe={weighed()} />);

    fireEvent.click(screen.getByTestId("maker-expected-loss-edit"));
    fireEvent.change(screen.getByTestId("maker-expected-loss-input"), {
      target: { value: "100" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-expected-loss-save"));
    });

    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("wraps the open loss editor's controls instead of pushing Cancel off screen", () => {
    // At 390 px the row was wider than the card and Cancel sat past the
    // screen's edge; a wrapping row keeps every control reachable.
    render(<ExpectedLossEditor recipe={weighed()} />);

    fireEvent.click(screen.getByTestId("maker-expected-loss-edit"));
    const save = screen.getByTestId("maker-expected-loss-save");
    const row = save.parentElement as HTMLElement;
    expect(row.className).toContain("flex-wrap");
    expect(row.className).toContain("max-w-full");
  });

  it("asks first when open drafts are planned from this recipe", async () => {
    mocks.openDrafts = 2;
    render(<ExpectedLossEditor recipe={weighed()} />);

    fireEvent.click(screen.getByTestId("maker-expected-loss-edit"));
    fireEvent.change(screen.getByTestId("maker-expected-loss-input"), {
      target: { value: "20" },
    });
    fireEvent.click(screen.getByTestId("maker-expected-loss-save"));

    expect(mocks.update).not.toHaveBeenCalled();
    expect(
      screen.getByText("Two open drafts keep their planned amount."),
    ).toBeInTheDocument();
  });
});

describe("a loss being typed when the phone is turned", () => {
  it("keeps the screen's shape", () => {
    const resize = mockResizableViewport();
    render(<ExpectedLossEditor recipe={weighed()} />);
    const layout = renderHook(() => useRecordOnPhone());
    fireEvent.click(screen.getByTestId("maker-expected-loss-edit"));

    resize(true);

    expect(layout.result.current).toBe(false);
  });
});
