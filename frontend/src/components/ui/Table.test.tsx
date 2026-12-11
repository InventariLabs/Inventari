import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Table, Th } from "./Table";

function renderTable(onSort = vi.fn()) {
  render(
    <Table caption="Products" className="min-w-[640px]">
      <thead>
        <tr>
          <Th sort="asc" onSort={onSort}>
            Name
          </Th>
          <Th onSort={() => {}} sortLabel="Sort by quantity">
            Quantity
          </Th>
          <Th sort="desc">Added</Th>
          <Th className="text-right">Notes</Th>
        </tr>
      </thead>
      <tbody />
    </Table>,
  );
  return onSort;
}

describe("Table", () => {
  it("is named by its caption", () => {
    renderTable();
    expect(screen.getByRole("table", { name: "Products" })).toBeInTheDocument();
  });

  it("scopes every heading to its column and gives them one style", () => {
    renderTable();
    const headings = screen.getAllByRole("columnheader");
    expect(headings).toHaveLength(4);
    for (const heading of headings) {
      expect(heading).toHaveAttribute("scope", "col");
      expect(heading).toHaveClass("uppercase", "text-xs", "px-4");
    }
    expect(headings[3]).toHaveClass("text-right");
  });

  it("says the order only on the columns the list is ordered by", () => {
    renderTable();
    const [name, quantity, added, notes] = screen.getAllByRole("columnheader");
    expect(name).toHaveAttribute("aria-sort", "ascending");
    expect(added).toHaveAttribute("aria-sort", "descending");
    expect(quantity).not.toHaveAttribute("aria-sort");
    expect(notes).not.toHaveAttribute("aria-sort");
  });

  it("makes a sortable heading a button, and no other", () => {
    const onSort = renderTable();
    fireEvent.click(screen.getByRole("button", { name: "Name" }));
    expect(onSort).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("button", { name: "Sort by quantity" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Notes" })).toBeNull();
  });
});
