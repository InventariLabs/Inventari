import { describe, expect, it } from "vitest";
import { useState } from "react";
import { fireEvent } from "@testing-library/react";
import { render, screen } from "@/test/utils";
import { EMPTY_STEP, NewRecipeSteps, type DraftStep } from "./NewRecipeSteps";

function Steps({ initial = [EMPTY_STEP] }: { initial?: DraftStep[] }) {
  const [steps, setSteps] = useState(initial);
  return <NewRecipeSteps steps={steps} onChange={setSteps} />;
}

const step = (index: number) =>
  screen.getByTestId(`maker-new-recipe-step-${index}`);

function write(index: number, text: string) {
  fireEvent.change(step(index), { target: { value: text } });
}

describe("NewRecipeSteps", () => {
  it("writes one step after another, the field keeping the focus", () => {
    render(<Steps />);
    step(0).focus();
    write(0, "Rub with salt");

    fireEvent.keyDown(step(0), { key: "Enter" });

    expect(step(0)).toHaveValue("Rub with salt");
    expect(step(1)).toHaveValue("");
    expect(step(1)).toHaveFocus();

    write(1, "Smoke");
    fireEvent.keyDown(step(1), { key: "Enter" });
    expect(step(2)).toHaveFocus();
  });

  it("adds no empty step, and leaves Shift+Enter to break a line", () => {
    render(<Steps />);

    fireEvent.keyDown(step(0), { key: "Enter" });
    expect(screen.queryByTestId("maker-new-recipe-step-1")).toBeNull();

    write(0, "Rub with salt");
    expect(fireEvent.keyDown(step(0), { key: "Enter", shiftKey: true })).toBe(
      true,
    );
    expect(screen.queryByTestId("maker-new-recipe-step-1")).toBeNull();
  });

  it("asks work and waiting only of a step that says something", () => {
    render(<Steps />);
    expect(screen.queryByTestId("maker-new-recipe-step-minutes-0")).toBeNull();

    write(0, "Cure in the fridge");

    expect(
      screen.getByTestId("maker-new-recipe-step-minutes-0"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("maker-new-recipe-step-wait-0"),
    ).toBeInTheDocument();
  });

  it("removes a written step emptied and closed with Enter", () => {
    render(
      <Steps initial={[{ text: "Mix", minutes: "", wait: "" }, EMPTY_STEP]} />,
    );
    write(0, "");

    fireEvent.keyDown(step(0), { key: "Enter" });

    expect(screen.queryByTestId("maker-new-recipe-step-1")).toBeNull();
    expect(step(0)).toHaveFocus();
  });

  it("removes a written step without the press taking the focus away", () => {
    render(
      <Steps
        initial={[{ text: "Mix", minutes: "10", wait: "" }, EMPTY_STEP]}
      />,
    );
    const remove = screen.getByRole("button", { name: "Remove step 1" });
    // Not cancelled, the press would blur the step and hide the button.
    expect(fireEvent.mouseDown(remove)).toBe(false);

    fireEvent.click(remove);

    expect(step(0)).toHaveValue("");
    expect(step(0)).toHaveFocus();
  });
});
