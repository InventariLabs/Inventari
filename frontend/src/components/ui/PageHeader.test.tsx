import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, it, expect, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import { useFormGuardStore } from "@/store/formGuardStore";
import { PageHeader } from "./PageHeader";

function renderHeader(actions?: React.ReactNode) {
  return render(
    <MemoryRouter>
      <PageHeader title="Recipes" actions={actions} />
    </MemoryRouter>,
  );
}

describe("PageHeader actions", () => {
  /**
   * Callers build the action group as one `flex … shrink-0` div of their
   * own, and below `sm` this wrapper is full-width: a group wider than a
   * phone then ran past the root's overflow-x-hidden and was cut off
   * unreachable — measured on /recipes at 320px in DE, the group was 331px
   * in a 296px row ("Neues Rezept" ending at 343px). The wrapper lends
   * every direct child shrink and wrap, so a group that does not fit folds
   * its buttons instead of leaving the screen — the same class fix the
   * ListControlBar row got.
   */
  it("lets an overwide action group fold its buttons, not leave the screen", () => {
    renderHeader(
      <div className="flex items-center gap-2 shrink-0 ml-auto">
        <button type="button">Neues Rezept</button>
        <button type="button">CSV/JSON importieren</button>
      </div>,
    );

    const group = screen.getByRole("button", {
      name: "Neues Rezept",
    }).parentElement!;
    const wrapper = group.parentElement!;
    expect(wrapper.className).toContain("[&>*]:shrink");
    expect(wrapper.className).toContain("[&>*]:flex-wrap");
  });

  it("renders a single action without lending it anything new", () => {
    renderHeader(<button type="button">Add</button>);
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
  });
});

describe("PageHeader steps", () => {
  it("stand between the title and the actions", () => {
    render(
      <MemoryRouter>
        <PageHeader
          title="Order 42"
          steps={<ol aria-label="Stages" />}
          actions={<button type="button">Edit</button>}
        />
      </MemoryRouter>,
    );
    const steps = screen.getByRole("list", { name: "Stages" });
    const follows = (a: Element, b: Element) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(follows(screen.getByRole("heading"), steps)).toBeTruthy();
    expect(
      follows(steps, screen.getByRole("button", { name: "Edit" })),
    ).toBeTruthy();
  });
});

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function renderBack(entries: string[], index: number, backTo = "/orders") {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={index}>
      <PageHeader title="Order 42" backTo={backTo} />
      <Where />
    </MemoryRouter>,
  );
}

/**
 * A name with no space in it -- 200 characters a recipe or a product
 * accepts -- has no place to wrap. The heading and the line under it break
 * inside the word, so the name stays within the page and off the actions.
 */
describe("PageHeader long names", () => {
  it("lets the heading and the subtitle break inside a word", () => {
    const long = "A".repeat(200);
    render(
      <MemoryRouter>
        <PageHeader title={long} subtitle={`${long}B`} />
      </MemoryRouter>,
    );
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.className).toContain("min-w-0");
    expect(heading.className).toContain("break-words");
    expect(screen.getByText(`${long}B`).className).toContain("break-words");
  });

  it("keeps a metric unit on the line of its number", () => {
    render(
      <MemoryRouter>
        <PageHeader title="Candle 200 ml, 3 lids" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading").textContent).toBe(
      "Candle 200\u00a0ml, 3 lids",
    );
  });

  // jsdom lays nothing out, so the classes that decide the wrap are pinned:
  // the actions give up the line before the title gives up its own.
  it("asks for the title's own width, so the actions wrap before it does", () => {
    render(
      <MemoryRouter>
        <PageHeader title="Order 42" subtitle="A much longer line under it" />
      </MemoryRouter>,
    );

    const block = screen.getByRole("heading").closest("div.sm\\:flex-1");
    expect(block).toHaveClass("sm:basis-auto", "sm:min-w-80");
    // The line under the heading does not widen the block, and has all of it:
    // the column holding the two grows past a short title.
    const line = screen.getByText("A much longer line under it");
    expect(line).toHaveClass("w-0", "min-w-full");
    expect(line.parentElement).toHaveClass("grow");
  });
});

describe("PageHeader parent", () => {
  afterEach(() => act(() => useFormGuardStore.getState().setDirtyForm(null)));

  function renderParent(onSelect: () => void) {
    render(
      <MemoryRouter initialEntries={["/orders/42/lines"]}>
        <PageHeader
          title="Lines"
          parent={{ label: "Order 42", to: "/orders/42", onSelect }}
        />
        <Where />
      </MemoryRouter>,
    );
    return screen.getByRole("link", { name: /^Back:\s*Order 42$/ });
  }

  it("names the screen above over the title and leaves the way there to the page", async () => {
    const onSelect = vi.fn();
    const link = renderParent(onSelect);

    expect(link).toHaveAttribute("href", "/orders/42");
    expect(
      link.compareDocumentPosition(screen.getByRole("heading")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await userEvent.click(link);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("where")).toHaveTextContent("/orders/42/lines");
  });

  it("asks before it leaves unsaved work", async () => {
    const onSelect = vi.fn();
    const link = renderParent(onSelect);
    act(() => useFormGuardStore.getState().setDirtyForm("form"));

    await userEvent.click(link);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("PageHeader back arrow", () => {
  afterEach(() => act(() => useFormGuardStore.getState().setDirtyForm(null)));

  it("steps back through history when the reader came from another screen", async () => {
    renderBack(["/stock", "/orders/42"], 1);

    await userEvent.click(screen.getByRole("button", { name: "Back" }));

    // History wins over `backTo`, so the arrow behaves like the browser button.
    expect(screen.getByTestId("where")).toHaveTextContent("/stock");
  });

  it("falls back to the parent screen on a deep link with no history", async () => {
    renderBack(["/orders/42"], 0);

    await userEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(screen.getByTestId("where")).toHaveTextContent(/^\/orders$/);
  });

  it("goes to the parent screen when a redirect replaced the only entry", async () => {
    // A replace hands the first entry a fresh key, but the browser still
    // counts one entry, so there is nothing to pop.
    window.history.replaceState({ idx: 0 }, "");
    render(
      <MemoryRouter
        initialEntries={[{ pathname: "/orders/42", key: "after-redirect" }]}
      >
        <PageHeader title="Order 42" backTo="/orders" />
        <Where />
      </MemoryRouter>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(screen.getByTestId("where")).toHaveTextContent(/^\/orders$/);
    window.history.replaceState(null, "");
  });

  it("asks before leaving a form with unsaved work, and stays put on Cancel", async () => {
    renderBack(["/orders/42"], 0);
    act(() => useFormGuardStore.getState().setDirtyForm("The order form"));

    await userEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(screen.getByTestId("where")).toHaveTextContent("/orders/42");
    await userEvent.click(
      await screen.findByRole("button", { name: "Cancel" }),
    );
    expect(screen.getByTestId("where")).toHaveTextContent("/orders/42");
  });

  it("leaves once the reader confirms the unsaved work may go", async () => {
    renderBack(["/orders/42"], 0);
    act(() => useFormGuardStore.getState().setDirtyForm("The order form"));

    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Leave anyway" }),
    );

    // The navigation lands a tick after the click resolves, in the confirm
    // promise's continuation; reading the path immediately races the router.
    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent(/^\/orders$/),
    );
  });
});

describe("PageHeader document title", () => {
  afterEach(() => {
    document.title = "Inventari";
  });

  it("names the tab after the heading and drops it with the page", () => {
    const { unmount } = renderHeader();
    expect(document.title).toBe("Recipes · Inventari");
    unmount();
    expect(document.title).toBe("Inventari");
  });
});
