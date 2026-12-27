import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RecipeProcessSteps } from "./RecipeProcessSteps";
import type { MakerRecipe } from "@/modules/maker/types/maker";

const updateRecipe = vi.fn();

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useUpdateMakerRecipe: () => ({
    mutateAsync: updateRecipe,
    isPending: false,
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const recipe = {
  id: "r-1",
  name: "Granola",
  process_steps: [
    { text: "Mix the oats", minutes: "10" },
    { text: "Bake for 20 minutes", minutes: "20" },
  ],
} as unknown as MakerRecipe;

function renderSteps(
  steps: MakerRecipe["process_steps"] = recipe.process_steps ?? [],
) {
  render(<RecipeProcessSteps recipe={{ ...recipe, process_steps: steps }} />);
  fireEvent.click(screen.getByTestId("maker-steps-edit"));
}

describe("RecipeProcessSteps in-place editing", () => {
  beforeEach(() => {
    updateRecipe.mockReset();
    updateRecipe.mockResolvedValue(undefined);
    // Steps are part of the formula — editing is the manager's.
    signInWith(["maker:read", "maker:write", "maker:manage"]);
  });

  afterEach(() => {
    signOut();
  });

  it("edits a step where it stands, keeping its position and time", async () => {
    renderSteps();
    fireEvent.change(screen.getByTestId("maker-steps-edit-1"), {
      target: { value: "Bake for 25 minutes" },
    });
    fireEvent.click(screen.getByTestId("maker-steps-save"));

    await waitFor(() => expect(updateRecipe).toHaveBeenCalled());
    expect(updateRecipe.mock.calls[0][0].data.process_steps).toEqual([
      { text: "Mix the oats", minutes: "10", wait_minutes: null },
      { text: "Bake for 25 minutes", minutes: "20", wait_minutes: null },
    ]);
  });

  it("keeps the step fields, Add step and delete on one height", () => {
    renderSteps();

    const minutes = screen.getByTestId("maker-steps-minutes-0");
    expect(minutes).toHaveClass("h-control", "md:h-10");
    expect(minutes).not.toHaveClass("h-8");

    const deleteButton = screen.getAllByRole("button", {
      name: "Delete",
    })[0];
    expect(deleteButton.parentElement).toHaveClass("items-end");
    expect(deleteButton).toHaveClass("h-touch", "md:h-10");
    expect(deleteButton).not.toHaveClass("md:h-8");

    const addButton = screen.getByRole("button", { name: "Add step" });
    expect(addButton).toHaveClass("h-control", "md:h-10");
    expect(addButton).not.toHaveClass("md:h-8");
  });

  it("saves the step typed in the add row, with its minutes, when Save is pressed", async () => {
    renderSteps();
    fireEvent.change(screen.getByTestId("maker-steps-input"), {
      target: { value: "Shape and bake at 160 C" },
    });
    fireEvent.change(screen.getByTestId("maker-steps-minutes-input"), {
      target: { value: "40" },
    });
    fireEvent.click(screen.getByTestId("maker-steps-save"));

    await waitFor(() => expect(updateRecipe).toHaveBeenCalled());
    expect(updateRecipe.mock.calls[0][0].data.process_steps).toEqual([
      { text: "Mix the oats", minutes: "10", wait_minutes: null },
      { text: "Bake for 20 minutes", minutes: "20", wait_minutes: null },
      { text: "Shape and bake at 160 C", minutes: "40", wait_minutes: null },
    ]);
  });

  it("asks before the X throws away a typed, unadded step", () => {
    renderSteps();
    fireEvent.change(screen.getByTestId("maker-steps-input"), {
      target: { value: "Cool on a rack" },
    });
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

    // The editor is still open, with the question on top of it.
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(screen.getByTestId("maker-steps-input")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /discard step/i }));
    expect(screen.queryByTestId("maker-steps-input")).toBeNull();
  });

  it("closes the editor without a question when the add row is empty", () => {
    renderSteps();
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByTestId("maker-steps-input")).toBeNull();
  });

  it("keeps newlines inside a step", async () => {
    renderSteps();
    fireEvent.change(screen.getByTestId("maker-steps-edit-0"), {
      target: { value: "Mix the oats\nthen the honey" },
    });
    fireEvent.click(screen.getByTestId("maker-steps-save"));

    await waitFor(() => expect(updateRecipe).toHaveBeenCalled());
    expect(updateRecipe.mock.calls[0][0].data.process_steps[0]).toEqual({
      text: "Mix the oats\nthen the honey",
      minutes: "10",
      wait_minutes: null,
    });
  });

  it("drops a step emptied out rather than saving a blank row", async () => {
    renderSteps();
    fireEvent.change(screen.getByTestId("maker-steps-edit-0"), {
      target: { value: "   " },
    });
    fireEvent.click(screen.getByTestId("maker-steps-save"));

    await waitFor(() => expect(updateRecipe).toHaveBeenCalled());
    expect(updateRecipe.mock.calls[0][0].data.process_steps).toEqual([
      { text: "Bake for 20 minutes", minutes: "20", wait_minutes: null },
    ]);
  });

  it("saves a step with no time as a step nobody timed", async () => {
    renderSteps([{ text: "Rest", minutes: null }]);
    fireEvent.click(screen.getByTestId("maker-steps-save"));

    await waitFor(() => expect(updateRecipe).toHaveBeenCalled());
    expect(updateRecipe.mock.calls[0][0].data.process_steps).toEqual([
      { text: "Rest", minutes: null, wait_minutes: null },
    ]);
  });

  it("keeps a step's waiting apart from its work, typed in days", async () => {
    renderSteps([{ text: "Cure", minutes: "15", wait_minutes: null }]);

    fireEvent.change(screen.getByTestId("maker-steps-wait-0-unit"), {
      target: { value: "days" },
    });
    fireEvent.change(screen.getByTestId("maker-steps-wait-0"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByTestId("maker-steps-save"));

    await waitFor(() => expect(updateRecipe).toHaveBeenCalled());
    expect(updateRecipe.mock.calls[0][0].data.process_steps).toEqual([
      { text: "Cure", minutes: "15", wait_minutes: "14400" },
    ]);
  });

  it("keeps a time typed key by key as it was typed", async () => {
    const user = userEvent.setup();
    renderSteps([{ text: "Smoke", minutes: null, wait_minutes: null }]);

    await user.selectOptions(
      screen.getByTestId("maker-steps-minutes-0-unit"),
      "hours",
    );
    const work = screen.getByTestId("maker-steps-minutes-0");
    await user.type(work, "1.05");
    expect(work).toHaveValue(1.05);
    fireEvent.click(screen.getByTestId("maker-steps-save"));

    await waitFor(() => expect(updateRecipe).toHaveBeenCalled());
    expect(updateRecipe.mock.calls[0][0].data.process_steps).toEqual([
      { text: "Smoke", minutes: "63", wait_minutes: null },
    ]);
  });

  it("reads the number first and the unit chosen after it together", async () => {
    const user = userEvent.setup();
    renderSteps([{ text: "Cure", minutes: null, wait_minutes: null }]);

    const wait = screen.getByTestId("maker-steps-wait-0");
    await user.type(wait, "10");
    await user.selectOptions(
      screen.getByTestId("maker-steps-wait-0-unit"),
      "days",
    );
    expect(wait).toHaveValue(10);
    fireEvent.click(screen.getByTestId("maker-steps-save"));

    await waitFor(() => expect(updateRecipe).toHaveBeenCalled());
    expect(updateRecipe.mock.calls[0][0].data.process_steps).toEqual([
      { text: "Cure", minutes: null, wait_minutes: "14400" },
    ]);
  });

  it("clears the add row's times once the step is added", async () => {
    const user = userEvent.setup();
    renderSteps([]);

    await user.type(screen.getByTestId("maker-steps-input"), "Rest");
    const work = screen.getByTestId("maker-steps-minutes-input");
    await user.type(work, "15");
    await user.click(screen.getByRole("button", { name: "Add step" }));

    expect(work).toHaveValue(null);
  });

  it("reads a stored time in the unit it fills", () => {
    render(
      <RecipeProcessSteps
        recipe={{
          ...recipe,
          process_steps: [
            { text: "Smoke", minutes: "60", wait_minutes: "14400" },
          ],
        }}
      />,
    );

    expect(screen.getByTestId("maker-step-minutes-0").textContent).toBe("1 h");
    expect(screen.getByTestId("maker-step-wait-0").textContent).toBe(
      "waits 10 days",
    );
  });

  it("writes a step in a field sized for an instruction, with the formatting toolbar", () => {
    renderSteps();
    const field = screen.getByTestId(
      "maker-steps-edit-0",
    ) as HTMLTextAreaElement;
    expect(field.rows).toBeGreaterThanOrEqual(4);
    expect(
      (screen.getByTestId("maker-steps-input") as HTMLTextAreaElement).rows,
    ).toBeGreaterThanOrEqual(4);
    // One toolbar per step being edited and one over the add row.
    expect(screen.getAllByRole("button", { name: "Bold" })).toHaveLength(3);

    field.focus();
    field.setSelectionRange(8, 12);
    fireEvent.click(screen.getAllByRole("button", { name: "Bold" })[0]);
    expect(field).toHaveValue("Mix the **oats**");

    fireEvent.click(screen.getAllByRole("button", { name: "Preview" })[0]);
    expect(screen.getByText("oats").tagName).toBe("STRONG");
  });

  it("shows how long a step takes beside it", () => {
    render(<RecipeProcessSteps recipe={recipe} />);
    expect(screen.getByTestId("maker-step-minutes-0").textContent).toBe(
      "10 min",
    );
    expect(screen.getByTestId("maker-step-minutes-1").textContent).toBe(
      "20 min",
    );
  });

  it("shows a step written in Markdown formatted, with its HTML left inert", () => {
    render(
      <RecipeProcessSteps
        recipe={{
          ...recipe,
          process_steps: [
            {
              text: "Heat to **80 C**\n\n- stir\n- skim\n\n<img src=x onerror=alert(1)>",
              minutes: null,
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("80 C").tagName).toBe("STRONG");
    expect(screen.getByText("stir").tagName).toBe("LI");
    expect(screen.getByText("skim").tagName).toBe("LI");
    expect(document.querySelector("img")).toBeNull();
  });

  it("keeps the line breaks of a step written without Markdown", () => {
    render(
      <RecipeProcessSteps
        recipe={{
          ...recipe,
          process_steps: [
            { text: "Mix the oats\nthen the honey", minutes: null },
          ],
        }}
      />,
    );
    expect(screen.getByText(/Mix the oats/).textContent).toBe(
      "Mix the oats\nthen the honey",
    );
  });
});
