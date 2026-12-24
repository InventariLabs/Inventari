import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ItemImportOutcome } from "@/components/import/types";
import { ImportRowsList } from "./ImportRowsList";

type Row = ItemImportOutcome["rows"][number];

const lineOf = (name: string) => screen.getByText(name).closest("li")!;

describe("ImportRowsList", () => {
  it("says of each row what became of it, and which product matched it by what", () => {
    const rows: Row[] = [
      {
        row: 1,
        name: "Something else",
        outcome: "joined",
        product: "Baking Powder",
        matched_by: "barcode",
      },
      {
        row: 2,
        name: "Coffee",
        outcome: "skipped",
        product: "Coffee",
        matched_by: "name",
      },
      {
        row: 3,
        name: "Baking soda",
        outcome: "updated",
        product: "Soda",
        matched_by: "sku",
      },
      { row: 5, name: "Sugar", outcome: "added" },
    ];
    render(<ImportRowsList rows={rows} />);

    expect(
      screen.getByText("Added to a product already here (1)"),
    ).toBeInTheDocument();
    expect(lineOf("Something else")).toHaveTextContent(
      "#1:Something elseMatched to “Baking Powder” by its barcode. The position is called “Baking Powder”; the row's name was not used.",
    );
    expect(screen.getByText("Left alone (1)")).toBeInTheDocument();
    expect(lineOf("Coffee")).toHaveTextContent(
      /^#2:CoffeeMatched to “Coffee” by its name\.$/,
    );
    expect(lineOf("Baking soda")).toHaveTextContent(
      "Matched to “Soda” by its SKU. The name is now “Baking soda”.",
    );
    expect(lineOf("Sugar")).toHaveTextContent(/^#5:Sugar$/);
  });

  it("says why a matched row was added all the same", () => {
    render(
      <ImportRowsList
        rows={[
          {
            row: 1,
            name: "Coffee",
            outcome: "joined",
            product: "Coffee",
            matched_by: "name",
            added_because: "new_location",
          },
        ]}
      />,
    );
    expect(lineOf("Coffee")).toHaveTextContent(
      "The product had no position at this location yet.",
    );
  });

  it("names the product of the sheet a row under another name went under", () => {
    render(
      <ImportRowsList
        rows={[
          {
            row: 2,
            name: "Another mint",
            outcome: "added",
            product: "Mint",
            matched_by: "barcode",
          },
        ]}
      />,
    );
    expect(lineOf("Another mint")).toHaveTextContent(
      "Matched to “Mint” by its barcode. The position is called “Mint”; the row's name was not used.",
    );
  });

  it("shows the first rows of a long sheet and the rest on request", () => {
    const rows = Array.from({ length: 25 }, (_, i): Row => ({
      row: i + 1,
      name: `Product ${i + 1}`,
      outcome: "added",
    }));
    render(<ImportRowsList rows={rows} />);
    const list = screen.getByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(10);

    fireEvent.click(screen.getByRole("button", { name: "Show all (25)" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(25);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
