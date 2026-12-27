import { addDays, format } from "date-fns";
import { describe, expect, it, vi } from "vitest";

import { buildItem } from "@/test/factories/item";
import { render, screen } from "@/test/utils";
import ItemPhoneRow from "./ItemPhoneRow";

const renderRow = (days: number, min_quantity: number | null = null) =>
  render(
    <ItemPhoneRow
      item={buildItem({
        id: "item-1",
        name: "Flour",
        quantity: "2",
        min_quantity,
        lot_name: "LOT-7",
        expiry_date: format(addDays(new Date(), days), "yyyy-MM-dd"),
      })}
      onItemClick={vi.fn()}
      onConsume={vi.fn()}
      isSelected={false}
      onToggleSelect={vi.fn()}
    />,
  );

describe("ItemPhoneRow — the date a row is judged by", () => {
  it("is plain text while there is time", () => {
    renderRow(400);

    const date = screen.getByTestId("item-expiry");
    expect(date).toHaveAttribute("data-expiry-state", "ok");
    expect(date).toHaveTextContent(/^until /);
    expect(date.className).toBe("");
    expect(date.querySelector("svg")).toBeNull();
  });

  it("is warning text with its icon once it is near, and low stock follows it", () => {
    renderRow(1, 5);

    const date = screen.getByTestId("item-expiry");
    expect(date).toHaveAttribute("data-expiry-state", "expiring");
    expect(date).toHaveClass("text-on-warning");
    expect(date.className).not.toMatch(/\bbg-/);
    expect(date.querySelector("svg")).not.toBeNull();
    expect(date.nextElementSibling).toHaveTextContent(/^Low$/);
  });

  it("is a filled badge only once it is past", () => {
    renderRow(-3);

    const date = screen.getByTestId("item-expiry");
    expect(date).toHaveAttribute("data-expiry-state", "expired");
    expect(date.className).toMatch(/\bbg-/);
  });

  it("stands on the line that says where and which one", () => {
    renderRow(400);

    expect(screen.getByTestId("item-expiry").parentElement).toHaveTextContent(
      /^Batch LOT-7/,
    );
  });
});
