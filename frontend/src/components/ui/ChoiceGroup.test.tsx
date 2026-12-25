import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import { ChoiceGroup } from "./ChoiceGroup";

function renderGrid(description?: string) {
  render(
    <ChoiceGroup
      label="Condition"
      layout="grid"
      value="good"
      onChange={vi.fn()}
      options={[{ id: "good", label: "Good", description }]}
    />,
  );
  return screen.getByRole("radiogroup");
}

describe("ChoiceGroup grid", () => {
  it("stacks options that carry a sentence on a phone", () => {
    expect(renderGrid("Comes back as available.")).toHaveClass(
      "grid-cols-1",
      "sm:grid-cols-3",
    );
  });

  it("keeps short options side by side", () => {
    expect(renderGrid()).toHaveClass("grid-cols-3");
  });
});

describe("ChoiceGroup pair", () => {
  it("keeps two short answers side by side on a phone too", () => {
    render(
      <ChoiceGroup
        label="Result"
        layout="pair"
        value=""
        onChange={vi.fn()}
        options={[
          { id: "a", label: "Passed" },
          { id: "b", label: "Failed" },
        ]}
      />,
    );

    const group = screen.getByRole("radiogroup", { name: "Result" });
    expect(group).toHaveClass("grid", "grid-cols-2");
    expect(screen.getByRole("radio", { name: "Passed" })).not.toHaveClass(
      "rounded-full",
    );
  });
});
