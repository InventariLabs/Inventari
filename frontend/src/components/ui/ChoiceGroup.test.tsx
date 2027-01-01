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

describe("ChoiceGroup outcome", () => {
  const LOW = "sm:[@media(max-height:500px)]:";
  const group = (props: { outcome?: string; help?: string }) => (
    <ChoiceGroup
      label="Source"
      value="a"
      onChange={vi.fn()}
      options={[{ id: "a", label: "Supplier" }]}
      {...props}
    />
  );

  // jsdom lays nothing out, so the classes that move the line are pinned.
  it("says it under the options, and on the label's line on a low screen", () => {
    render(group({ outcome: "The office gets: Receipt" }));
    const line = screen.getByText("The office gets: Receipt");
    const options = screen.getByRole("radiogroup");
    expect(options.nextElementSibling).toBe(line);
    expect(line).toHaveClass("pt-2.5", `${LOW}pt-0`);
    expect(line.parentElement).toHaveClass(`${LOW}flex`);
    expect(options).toHaveClass(`${LOW}order-1`, `${LOW}w-full`);
  });

  it("leaves a group without one, or with help, in its usual order", () => {
    const { rerender } = render(group({}));
    const options = () => screen.getByRole("radiogroup");
    expect(options().className).not.toContain(LOW);
    expect(options().parentElement!.className).not.toContain(LOW);

    rerender(group({ outcome: "The office gets: Receipt", help: "Why" }));
    expect(options().className).not.toContain(LOW);
    expect(screen.getByText("The office gets: Receipt")).toHaveClass("pt-2.5");
  });
});
