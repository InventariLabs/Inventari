import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { render, screen, within } from "@/test/utils";
import { PhoneList, PhoneListRow, PhoneListTop } from "./PhoneList";

const search = { value: "", onChange: () => {}, placeholder: "Search" };

describe("PhoneListTop", () => {
  it("shows on the button how many filters are on, and clears from the sheet", async () => {
    const onClear = vi.fn();
    const user = userEvent.setup();
    render(
      <PhoneListTop
        search={search}
        sheet={{ activeCount: 2, onClear, children: <p>Every filter</p> }}
      />,
    );

    const button = screen.getByRole("button", { name: /Filters and sorting/ });
    expect(button).toHaveTextContent("2");
    await user.click(button);
    const sheet = within(
      await screen.findByRole("dialog", { name: "Filters and sorting" }),
    );
    expect(sheet.getByText("Every filter")).toBeInTheDocument();
    await user.click(sheet.getByRole("button", { name: "Clear" }));
    expect(onClear).toHaveBeenCalledOnce();
    await user.click(sheet.getByRole("button", { name: "Show" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("explains the records it leaves out when their count is tapped", async () => {
    const user = userEvent.setup();
    render(
      <PhoneListTop
        search={search}
        sheet={{ activeCount: 0, onClear: () => {}, children: null }}
        summary="86 products"
        hidden={{ label: "71 hidden", notice: <p>Why they are hidden</p> }}
      />,
    );

    const count = screen.getByRole("button", { name: "71 hidden" });
    expect(count).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Why they are hidden")).not.toBeInTheDocument();
    await user.click(count);
    expect(count).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Why they are hidden")).toBeInTheDocument();
  });
});

describe("PhoneListTop with nothing to filter", () => {
  it("has the search field alone", () => {
    render(<PhoneListTop search={search} summary="3 products" />);
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    expect(screen.queryByTestId("list-filters")).not.toBeInTheDocument();
  });

  it("names the order only beside the count of a list", () => {
    const { rerender } = render(
      <PhoneListTop search={search} sortLabel="Name" />,
    );
    expect(screen.queryByText("Name")).not.toBeInTheDocument();

    rerender(
      <PhoneListTop search={search} summary="3 products" sortLabel="Name" />,
    );
    expect(screen.getByText("Name")).toBeInTheDocument();

    rerender(<PhoneListTop search={search} summary={0} sortLabel="Name" />);
    expect(screen.getByText("Name")).toBeInTheDocument();
  });
});

describe("PhoneListTop without a search", () => {
  it("ends the row of chips with the filter button", () => {
    render(
      <PhoneListTop
        chips={[
          { key: "late", label: "Late", active: false, onToggle: () => {} },
        ]}
        sheet={{ activeCount: 1, onClear: () => {}, children: null }}
      />,
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    const [chip, filters] = screen.getAllByRole("button");
    expect(chip).toHaveTextContent("Late");
    expect(filters).toBe(screen.getByTestId("list-filters"));
    expect(filters.parentElement).toContainElement(chip);
    // One row, one height.
    expect(chip).toHaveClass("h-control-sm");
    expect(filters).toHaveClass("h-control-sm", "w-control-sm");
  });
});

describe("PhoneListTop with nothing to search", () => {
  it("keeps the filter button and the count, and draws no search field", async () => {
    const user = userEvent.setup();
    render(
      <PhoneListTop
        sheet={{ activeCount: 1, onClear: () => {}, children: <p>Dates</p> }}
        chips={[{ key: "all", label: "All", active: true, onToggle: () => {} }]}
        summary="3 movements"
      />,
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByTestId("filter-all")).toBeInTheDocument();
    expect(screen.getByText("3 movements")).toBeInTheDocument();
    await user.click(screen.getByTestId("list-filters"));
    expect(await screen.findByText("Dates")).toBeInTheDocument();
  });
});

describe("PhoneListRow", () => {
  it("names the row in a heading that opens it, beside its checkbox and action", async () => {
    const onOpen = vi.fn();
    const onSelect = vi.fn();
    const onAction = vi.fn();
    const user = userEvent.setup();
    render(
      <PhoneList>
        <PhoneListRow
          title="Flour"
          onOpen={onOpen}
          value="3 kg"
          selection={{
            checked: false,
            onChange: onSelect,
            label: "Select Flour",
          }}
          action={<button onClick={onAction}>Take one</button>}
        >
          <p>Pantry</p>
        </PhoneListRow>
      </PhoneList>,
    );

    const name = within(
      screen.getByRole("heading", { name: "Flour" }),
    ).getByRole("button");
    await user.click(name);
    expect(onOpen).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("checkbox", { name: "Select Flour" }));
    await user.click(screen.getByRole("button", { name: "Take one" }));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onAction).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledOnce();
    expect(screen.getByRole("listitem")).toHaveTextContent("3 kg");
  });

  it("is a link to the record's screen, until the list is selecting", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<PhoneListRow title="Drill" to="/tools/1" />);
    expect(screen.getByRole("link", { name: "Drill" })).toHaveAttribute(
      "href",
      "/tools/1",
    );

    rerender(
      <PhoneListRow
        title="Drill"
        to="/tools/1"
        selection={{
          checked: false,
          onChange: onSelect,
          label: "Select Drill",
        }}
      />,
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Drill" }));
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it("keeps the whole name, however long", () => {
    // Names that differ only at the end have to stay apart in the list.
    const long = "Elderflower syrup from the north orchard, second pressing";
    render(<PhoneListRow title={long} to="/recipes/1" />);
    const name = screen.getByText(long);
    expect(name).toHaveClass("row-name");
    expect(name.className).not.toMatch(/line-clamp|truncate/);
  });

  it("has a plain name when the record opens nothing", () => {
    render(<PhoneListRow title="Main hall" />);
    const name = screen.getByRole("heading", { name: "Main hall" });
    expect(within(name).queryByRole("button")).not.toBeInTheDocument();
    expect(within(name).queryByRole("link")).not.toBeInTheDocument();
  });

  it("draws what stands below outside the name's column, under the value and the action", () => {
    render(
      <PhoneList>
        <PhoneListRow
          title="Tinned soup"
          value="140 of 200"
          action={<button>Add</button>}
          below={<p>60 still needed</p>}
        >
          <p>Shelf A</p>
        </PhoneListRow>
        <PhoneListRow title="Tea" value="3" />
      </PhoneList>,
    );
    const [withLine, plain] = screen.getAllByRole("listitem");
    const line = within(withLine).getByText("60 still needed").parentElement!;
    const parts = line.parentElement!;

    // The row's own parts are its siblings, so the line is as wide as them all.
    expect(line).toHaveClass("w-full");
    expect(parts).toHaveClass("flex-wrap");
    expect(parts.lastElementChild).toBe(line);
    for (const part of ["Tinned soup", "140 of 200", "Add", "Shelf A"]) {
      expect(parts).toContainElement(within(withLine).getByText(part));
      expect(line).not.toHaveTextContent(part);
    }
    expect(plain.firstElementChild).not.toHaveClass("flex-wrap");
  });

  it("opens in place, says so, and keeps what it holds out of the way when closed", () => {
    const row = (expanded: boolean) => (
      <PhoneList>
        <PhoneListRow
          title="Milk"
          onOpen={() => {}}
          expanded={expanded}
          panel={<p>The box to count in</p>}
        />
      </PhoneList>
    );
    const { rerender } = render(row(false));
    const name = screen.getByRole("button", { name: "Milk" });
    expect(name).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("The box to count in")).not.toBeInTheDocument();

    rerender(row(true));

    expect(name).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("The box to count in")).toBeInTheDocument();
  });

  it("ends in an arrow, unless something stands at the end of the name's line", () => {
    const row = (aside?: string) => (
      <PhoneList>
        <PhoneListRow
          title="Milk"
          onOpen={() => {}}
          expanded={false}
          aside={aside}
        />
      </PhoneList>
    );
    const { container, rerender } = render(row());
    expect(container.querySelector("svg")).not.toBeNull();

    rerender(row("25.12, 19:44"));
    expect(screen.getByText("25.12, 19:44")).toBeInTheDocument();
    expect(container.querySelector("svg")).toBeNull();
    expect(screen.getByRole("button", { name: "Milk" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("keeps the whole name on a row that opens in place, closed or open", () => {
    const row = (expanded: boolean) => (
      <PhoneList>
        <PhoneListRow
          title="Wholemeal rye flour"
          onOpen={() => {}}
          expanded={expanded}
        />
      </PhoneList>
    );
    const { rerender } = render(row(false));
    const name = screen.getByText("Wholemeal rye flour");
    expect(name).toHaveClass("row-name");
    expect(name.className).not.toMatch(/line-clamp|truncate/);

    rerender(row(true));

    expect(name).toHaveClass("row-name");
    expect(name.className).not.toMatch(/line-clamp|truncate/);
  });
});
