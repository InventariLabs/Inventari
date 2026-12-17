import { describe, expect, it, vi } from "vitest";
import { render } from "@/test/utils";
import { DateTimeField } from "./DateTimeField";

describe("DateTimeField", () => {
  it("keeps both tracks shrinkable inside a two-column sheet", () => {
    const { container } = render(
      <DateTimeField
        id="block-end"
        label="Do"
        date="2026-12-20"
        time="16:00"
        onDateChange={vi.fn()}
        onTimeChange={vi.fn()}
      />,
    );

    const root = container.firstElementChild!;
    expect(root).toHaveClass("min-w-0");
    // Fixed track floors summed to 232px with the gap, 2px more than the
    // 230px column beside the sibling DateTimeField, so the time control
    // poked past the sheet's right edge. Zero floors let both tracks shrink.
    const grid = root.querySelector(".grid")!;
    expect(grid.className).toContain("grid-cols-[minmax(0,3fr)_minmax(0,2fr)]");
  });
});
