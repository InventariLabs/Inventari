import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import { NewRecipeSteps } from "./NewRecipeSteps";

describe("NewRecipeSteps", () => {
  it("puts a step's delete button on the inputs' row, at their height", () => {
    render(
      <NewRecipeSteps
        steps={[{ text: "Mix", minutes: "10", wait: "" }]}
        onChange={vi.fn()}
      />,
    );

    const minutes = screen.getByTestId("maker-new-recipe-step-minutes-0");
    expect(minutes).toHaveClass("h-control", "md:h-10");
    expect(minutes).not.toHaveClass("h-8");

    const remove = screen.getByRole("button", { name: "Remove step 1" });
    expect(remove.parentElement).toHaveClass("flex", "items-end");
    expect(remove.parentElement).toContainElement(minutes);
    expect(remove).toHaveClass("h-touch", "md:h-10");
  });
});
