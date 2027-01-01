import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { Link, MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { useShellBack } from "@/hooks/useShellBack";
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

describe("PageHeader link to the level above", () => {
  const TO_ORDERS = /^Back:\s*Orders$/;
  beforeEach(() => sessionStorage.clear());
  afterEach(() => act(() => useFormGuardStore.getState().setDirtyForm(null)));

  /** The app's shell, which keeps track of the entry before this one. */
  function Shell() {
    useShellBack("/orders", "/");
    const { pathname, search } = useLocation();
    const navigate = useNavigate();
    return (
      <>
        <output data-testid="where">{pathname + search}</output>
        <button type="button" onClick={() => navigate(-1)}>
          Browser back
        </button>
        <button type="button" onClick={() => navigate(1)}>
          Browser forward
        </button>
        {pathname === "/orders/42" ? (
          <PageHeader title="Order 42" backTo="/orders" backLabel="Orders" />
        ) : (
          <Link to="/orders/42">Open the order</Link>
        )}
      </>
    );
  }

  const renderShell = (entries: string[]) =>
    render(
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <Shell />
      </MemoryRouter>,
    );
  const press = (role: "link" | "button", name: string | RegExp) =>
    userEvent.click(screen.getByRole(role, { name }));
  const where = () => screen.getByTestId("where");

  it("pops to the level when it is the entry before, so its filters stay", async () => {
    renderShell(["/start", "/orders?status=open"]);
    await press("link", "Open the order");
    await press("link", TO_ORDERS);
    expect(where()).toHaveTextContent("/orders?status=open");
    await press("button", "Browser back");
    expect(where()).toHaveTextContent("/start");
  });

  it("goes to the level it names, not to the screen the reader came from", async () => {
    renderShell(["/stock"]);
    await press("link", "Open the order");
    await press("link", TO_ORDERS);
    expect(where()).toHaveTextContent(/^\/orders$/);
    // The order's page made room for the list, so it is not behind it.
    await press("button", "Browser back");
    expect(where()).toHaveTextContent("/stock");
  });

  it("knows the entry before after the browser's own back and forward", async () => {
    renderShell(["/start", "/orders?status=open"]);
    await press("link", "Open the order");
    await press("button", "Browser back");
    await press("button", "Browser forward");
    await press("link", TO_ORDERS);
    expect(where()).toHaveTextContent("/orders?status=open");
    await press("button", "Browser back");
    expect(where()).toHaveTextContent("/start");
  });

  it("goes to the level when the entry before is unknown", async () => {
    render(
      <MemoryRouter initialEntries={["/stock", "/orders/42"]} initialIndex={1}>
        <PageHeader title="Order 42" backTo="/orders" backLabel="Orders" />
        <Where />
      </MemoryRouter>,
    );
    await press("link", TO_ORDERS);
    expect(where()).toHaveTextContent(/^\/orders$/);
  });

  it("goes to the level from a direct link, with nothing before it", async () => {
    renderShell(["/orders/42"]);
    await press("link", TO_ORDERS);
    expect(where()).toHaveTextContent(/^\/orders$/);
  });

  it("says Back alone where the level has no name", () => {
    render(
      <MemoryRouter>
        <PageHeader title="Order 42" backTo="/orders" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Back" })).toHaveAttribute(
      "href",
      "/orders",
    );
  });

  it("stands over the title, and nothing pushes the title off the page's edge", () => {
    renderShell(["/orders/42"]);
    const link = screen.getByRole("link", { name: TO_ORDERS });
    const heading = screen.getByRole("heading");
    expect(
      link.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    const row = heading.closest("[data-page-header]")!;
    expect(row.textContent).toBe("Order 42");
    expect(row.querySelector("svg")).toBeNull();
  });

  // jsdom lays nothing out, so the classes that carry the sizes are pinned.
  it("is 28px high, pressed on 44px under a finger, and left out on a phone", () => {
    renderShell(["/orders/42"]);
    expect(screen.getByRole("link", { name: TO_ORDERS })).toHaveClass(
      "sm:min-h-7",
      "touch:min-h-touch",
      "sm:touch:-my-2",
      "sm:touch:py-2",
      "sm:touch:max-w-80",
      "max-sm:hidden",
    );
  });

  it("takes the subtitle's line on a low screen, unless a phone keeps it", () => {
    const LOW = "[@media(max-height:500px)]:hidden";
    const header = (backTo?: string, subtitleOnPhone = false) => (
      <MemoryRouter>
        <PageHeader
          title="Order 42"
          subtitle="Due on Friday"
          subtitleOnPhone={subtitleOnPhone}
          backTo={backTo}
        />
      </MemoryRouter>
    );
    const { rerender } = render(header("/orders"));
    const subtitle = () => screen.getByText("Due on Friday");
    expect(subtitle()).toHaveClass(LOW);

    rerender(header("/orders", true));
    expect(subtitle()).not.toHaveClass(LOW);
    // With no way back there is no link to make room for.
    rerender(header());
    expect(subtitle()).not.toHaveClass(LOW);
  });

  it("wraps a long name inside the page", () => {
    const long = "A".repeat(200);
    render(
      <MemoryRouter>
        <PageHeader title="Lines" backTo="/orders/42" backLabel={long} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link")).toHaveClass("max-w-full");
    expect(screen.getByText(long)).toHaveClass("min-w-0", "break-words");
  });

  it("leaves a click that opens a new tab to the browser", async () => {
    renderShell(["/orders/42"]);
    act(() => useFormGuardStore.getState().setDirtyForm("The order form"));
    const click = createEvent.click(
      screen.getByRole("link", { name: TO_ORDERS }),
      { ctrlKey: true },
    );
    fireEvent(screen.getByRole("link", { name: TO_ORDERS }), click);
    expect(click.defaultPrevented).toBe(false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(where()).toHaveTextContent("/orders/42");
  });

  it("asks before leaving a form with unsaved work, and stays put on Cancel", async () => {
    renderShell(["/orders/42"]);
    act(() => useFormGuardStore.getState().setDirtyForm("The order form"));

    await press("link", TO_ORDERS);

    expect(where()).toHaveTextContent("/orders/42");
    await userEvent.click(
      await screen.findByRole("button", { name: "Cancel" }),
    );
    expect(where()).toHaveTextContent("/orders/42");
  });

  it("leaves once the reader confirms the unsaved work may go", async () => {
    renderShell(["/orders/42"]);
    act(() => useFormGuardStore.getState().setDirtyForm("The order form"));

    await press("link", TO_ORDERS);
    await userEvent.click(
      await screen.findByRole("button", { name: "Leave anyway" }),
    );

    // The navigation lands a tick after the click resolves, in the confirm
    // promise's continuation; reading the path immediately races the router.
    await waitFor(() => expect(where()).toHaveTextContent(/^\/orders$/));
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
