import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ActionBar } from "@/components/ui/ActionBar";
import { PageHeader } from "@/components/ui/PageHeader";
import { PageActions, type PageAction } from "@/components/ui/PageActions";
import { mockPhoneViewport } from "@/test/viewport";

const pressed = vi.fn<(id: string) => void>();
const action = (
  id: string,
  label: string,
  rest: Partial<PageAction> = {},
): PageAction => ({ id, label, onSelect: () => pressed(id), ...rest });

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function renderPage(actions: PageAction[], page?: React.ReactNode) {
  return render(
    <MemoryRouter>
      <PageHeader
        title="OUT/2026/010"
        actions={<PageActions actions={actions} />}
      />
      {page}
      <Where />
    </MemoryRouter>,
  );
}

const bar = () => screen.queryByRole("region", { name: "Actions" });
const labels = (box: HTMLElement) =>
  within(box)
    .getAllByRole("button")
    .map((button) => button.textContent);
const openMenu = () => {
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  return screen.getByRole("dialog", { name: "More actions" });
};

beforeEach(() => pressed.mockReset());

describe("PageActions on a phone", () => {
  beforeEach(() => mockPhoneViewport());

  const record = [
    action("cancel", "Cancel document", { destructive: true }),
    action("post", "Dispatch goods", { role: "next" }),
    action("pack", "Pack", { role: "second" }),
    action("pdf", "Download PDF"),
  ];

  it("puts the due step at the right of the bar and one more at its left", () => {
    renderPage(record);

    expect(labels(bar()!)).toEqual(["Pack", "Dispatch goods"]);
    fireEvent.click(within(bar()!).getByRole("button", { name: "Pack" }));
    fireEvent.click(
      within(bar()!).getByRole("button", { name: "Dispatch goods" }),
    );
    expect(pressed.mock.calls).toEqual([["pack"], ["post"]]);
  });

  it("keeps everything else behind the three dots, the destructive one last", () => {
    renderPage(record);

    const menu = openMenu();
    expect(within(menu).getByRole("separator")).toBeInTheDocument();
    expect(
      labels(menu).filter((label) => record.some((one) => one.label === label)),
    ).toEqual(["Download PDF", "Cancel document"]);

    fireEvent.click(
      within(menu).getByRole("button", { name: "Cancel document" }),
    );
    expect(pressed).toHaveBeenCalledWith("cancel");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("has no bar and no three dots when there is nothing for them", () => {
    renderPage([action("pack", "Pack", { role: "second" })]);
    expect(bar()).not.toBeInTheDocument();
    // Beside no due step the second one is an action like any other.
    expect(within(openMenu()).getByText("Pack")).toBeInTheDocument();
  });

  it("keeps a list's create button in the header, after the three dots", () => {
    renderPage([
      action("new", "New document", { role: "create" }),
      action("import", "Import"),
    ]);

    const [dots, create, ...rest] = screen.getAllByRole("button");
    expect(dots).toHaveAccessibleName("More actions");
    expect(create).toHaveAccessibleName("New document");
    expect(rest).toEqual([]);
    expect(bar()).not.toBeInTheDocument();
    expect(
      within(openMenu()).queryByText("New document"),
    ).not.toBeInTheDocument();
  });

  it("shows only the icon of a create button whose words do not fit", () => {
    const scroll = vi
      .spyOn(HTMLElement.prototype, "scrollWidth", "get")
      .mockReturnValue(300);
    const client = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(120);
    renderPage([action("new", "New document", { role: "create" })]);
    scroll.mockRestore();
    client.mockRestore();

    const create = screen.getByRole("button", { name: "New document" });
    expect(create).toHaveAttribute("data-short");
  });

  it("follows an action that leads to another screen", () => {
    renderPage([action("templates", "Templates", { to: "/templates" })]);
    fireEvent.click(
      within(openMenu()).getByRole("button", { name: "Templates" }),
    );
    expect(screen.getByTestId("where")).toHaveTextContent("/templates");
  });

  it("gives the bar to the part of the page being worked in", () => {
    const form = <ActionBar next={{ label: "Save count", onClick: vi.fn() }} />;
    renderPage(record, form);

    expect(screen.getAllByRole("region", { name: "Actions" })).toHaveLength(1);
    expect(labels(bar()!)).toEqual(["Save count"]);
    const menu = openMenu();
    expect(within(menu).getByText("Dispatch goods")).toBeInTheDocument();
    expect(within(menu).getByText("Pack")).toBeInTheDocument();
  });

  it("keeps the focus on a step that moves from second to due", () => {
    const scan = action("scan", "Scan", { role: "next" });
    const page = (actions: PageAction[]) => (
      <MemoryRouter>
        <PageHeader
          title="OUT/2026/010"
          actions={<PageActions actions={actions} />}
        />
      </MemoryRouter>
    );
    const { rerender } = render(page([scan]));
    const button = screen.getByRole("button", { name: "Scan" });
    button.focus();

    rerender(
      page([
        { ...scan, role: "second" },
        action("finish", "Finish", { role: "next" }),
      ]),
    );

    expect(screen.getByRole("button", { name: "Scan" })).toBe(button);
    expect(button).toHaveFocus();
  });

  it("leaves out what exists on a wide screen alone", () => {
    renderPage([
      action("pdf", "Download PDF"),
      action("cancel", "Cancel document", { only: "wide" }),
    ]);
    expect(
      within(openMenu()).queryByText("Cancel document"),
    ).not.toBeInTheDocument();
  });
});

describe("PageActions from md up", () => {
  it("shows the actions as buttons in the order given, with no bar", () => {
    renderPage([
      action("post", "Dispatch goods", { role: "next" }),
      action("pack", "Pack", { role: "second" }),
      action("resume", "Continue", { only: "phone" }),
      action("pdf", "Download PDF", { badge: <span>3</span> }),
      action("plan", "Confirm", { folded: true }),
    ]);

    expect(bar()).not.toBeInTheDocument();
    expect(
      screen
        .getAllByRole("button")
        .map(
          (button) => button.getAttribute("aria-label") ?? button.textContent,
        ),
    ).toEqual(["Dispatch goods", "Pack", "Download PDF3", "More actions"]);

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    act(() => screen.getByRole("button", { name: "Confirm" }).click());
    expect(pressed).toHaveBeenCalledWith("plan");
  });
});

describe("ActionBar", () => {
  it("stands at the end of the page while it may not be pinned", () => {
    mockPhoneViewport();
    const buttons = { next: { label: "Save", onClick: vi.fn() } };
    const { rerender } = render(<ActionBar {...buttons} />);
    expect(bar()).toBeInTheDocument();

    rerender(<ActionBar {...buttons} pinnedOnPhone={false} />);
    expect(bar()).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("gives both buttons one height, whatever their words", () => {
    mockPhoneViewport();
    render(
      <ActionBar
        second={{ label: "Pack", onClick: vi.fn() }}
        next={{ label: "Complete and post stock", onClick: vi.fn() }}
      />,
    );
    // A minimum height would let the longer label grow its button.
    for (const button of screen.getAllByRole("button")) {
      expect(button).toHaveClass("h-control-lg");
      expect(button.className).not.toContain("min-h-");
    }
  });

  it("is a named region from md up when it is given a name", () => {
    render(
      <ActionBar
        label="Save the changes on this page"
        next={{ label: "Save", onClick: vi.fn() }}
      />,
    );
    expect(
      screen.getByRole("region", { name: "Save the changes on this page" }),
    ).toBeInTheDocument();
  });

  it("keeps one button's element when it changes places in the bar", () => {
    mockPhoneViewport();
    const scan = { id: "scan", label: "Scan", onClick: vi.fn() };
    const { rerender } = render(<ActionBar next={scan} />);
    const button = screen.getByRole("button", { name: "Scan" });

    rerender(
      <ActionBar second={scan} next={{ label: "Receive", onClick: vi.fn() }} />,
    );
    expect(screen.getByRole("button", { name: "Scan" })).toBe(button);
  });
});
