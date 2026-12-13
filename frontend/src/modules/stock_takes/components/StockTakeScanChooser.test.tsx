import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import StockTakeScanChooser from "./StockTakeScanChooser";
import type { StockTakeItem } from "../types/stock-takes";
import { buildItem } from "@/test/factories/item";

const row = (over: Partial<StockTakeItem>): StockTakeItem =>
  ({
    id: "row-1",
    item_id: "item-1",
    item_name: "Basmati rice",
    shelf_location: "Aisle 2",
    lot_name: null,
    ...over,
  }) as StockTakeItem;

const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const expiring = buildItem({ effective_expiry_date: inDays(90) });

describe("StockTakeScanChooser", () => {
  it("tells two batches of one product apart by the number on the pack", () => {
    render(
      <StockTakeScanChooser
        rows={[
          row({ id: "a", item_id: "item-a", lot_name: "LOT-A" }),
          row({ id: "b", item_id: "item-b", lot_name: "LOT-B" }),
        ]}
        getItemById={() => expiring}
        onChoose={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/LOT-A/)).toBeInTheDocument();
    expect(screen.getByText(/LOT-B/)).toBeInTheDocument();
    expect(screen.getAllByText(/Aisle 2/)).toHaveLength(2);
  });

  it("lists the rows from the earliest expiry to the undated one", () => {
    const dated: Record<string, string | null> = {
      "item-none": null,
      "item-late": inDays(270),
      "item-soon": inDays(90),
    };
    render(
      <StockTakeScanChooser
        rows={Object.keys(dated).map((id) =>
          row({ id, item_id: id, lot_name: id }),
        )}
        getItemById={(id) => buildItem({ effective_expiry_date: dated[id] })}
        onChoose={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(
      screen
        .getAllByText(/item-(none|late|soon)/)
        .map((node) => node.textContent?.match(/item-\w+/)?.[0]),
    ).toEqual(["item-soon", "item-late", "item-none"]);
  });

  it("leaves the batch out for a row that has none", () => {
    render(
      <StockTakeScanChooser
        rows={[row({}), row({ id: "b", item_id: "item-b" })]}
        getItemById={() => undefined}
        onChoose={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByText(/Batch/)).toBeNull();
  });
});
