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

  it("cuts a long name at two lines only while the row is closed", () => {
    const row = (expanded: boolean) => (
      <PhoneList>
        <PhoneListRow
          title={<>Wholemeal rye flour</>}
          onOpen={() => {}}
          expanded={expanded}
        />
      </PhoneList>
    );
    const { rerender } = render(row(false));
    const name = screen.getByText("Wholemeal rye flour");
    expect(name).toHaveClass("line-clamp-2");

    rerender(row(true));

    expect(name).not.toHaveClass("line-clamp-2");
  });
});
