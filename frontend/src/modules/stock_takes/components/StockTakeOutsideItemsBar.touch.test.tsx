import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@/test/utils";
import type { Item } from "@/types";
import StockTakeOutsideItemsBar from "./StockTakeOutsideItemsBar";

/**
 * A tablet and a phone held sideways show the unfolded bar and are pressed
 * with a finger. jsdom lays nothing out, so this asserts the classes.
 */
describe("StockTakeOutsideItemsBar — touch targets", () => {
  it.each([
    ["unfolded", false, "h-control-sm"],
    ["folded", true, "min-h-control-sm"],
  ])("gives the %s bar's add button the floor", (_, folded, floor) => {
    render(
      <StockTakeOutsideItemsBar
        items={[{ id: "1", name: "Flour" } as Item]}
        folded={folded}
        onAdd={vi.fn()}
      />,
    );
    if (folded) screen.getByRole("group").setAttribute("open", "");

    const add = screen.getByRole("button", { name: "Add as surplus" });
    expect(add).toHaveClass(floor);
  });
});
