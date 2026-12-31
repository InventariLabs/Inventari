import { useState } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@/test/utils";
import userEvent from "@testing-library/user-event";
import { ProductCombobox, type ProductComboboxOption } from "./ProductCombobox";
import { Sheet } from "./Sheet";
import { fakeClock, passTime } from "@/test/time";
import { watchScrolling } from "@/test/scrolling";

const search = vi.fn<(query: string) => Promise<ProductComboboxOption[]>>();
const onSelect = vi.fn();

function stub(name: string): ProductComboboxOption {
  return {
    product_template_id: `tpl-${name.toLowerCase()}`,
    name,
    sku: null,
    barcode: null,
    image_url: null,
    is_stub: false,
  };
}

const baseProps = {
  value: null,
  onSelect,
  search,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Lets the frame already asked for run, inside `act` for what it sets. */
async function nextFrame() {
  await act(
    () => new Promise<void>((done) => requestAnimationFrame(() => done())),
  );
}

describe("ProductCombobox", () => {
  it("tells the caller what is typed, and that a pick has emptied it", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups")]);
    const onQueryChange = vi.fn();
    render(<ProductCombobox {...baseProps} onQueryChange={onQueryChange} />);

    await user.type(screen.getByRole("combobox"), "la ");
    expect(onQueryChange).toHaveBeenLastCalledWith("la");

    await user.click(await screen.findByRole("option"));
    expect(onQueryChange).toHaveBeenLastCalledWith("");
  });

  it("queries the search function once per 250 ms of typing", async () => {
    // Fake timers give the assertion a clock: the debounce must collapse a
    // burst of keystrokes into one query, and the promise resolves inside the
    // fake time.
    vi.useFakeTimers();
    search.mockResolvedValue([stub("Latte cups")]);

    // Type with fireEvent, not userEvent: userEvent's delays respect the fake
    // clock and add their own waits on top of ours.
    render(<ProductCombobox {...baseProps} />);
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "la" },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(249);
    });
    expect(search).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2);
    });
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("lets the arrow keys move the highlight and Enter pick", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups"), stub("Cutlery")]);
    render(<ProductCombobox {...baseProps} />);
    const input = screen.getByRole("combobox");

    await user.type(input, "la");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));

    await user.keyboard("{ArrowDown}");
    expect(input).toHaveAttribute(
      "aria-activedescendant",
      screen.getAllByRole("option")[0].id,
    );
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveAttribute(
      "aria-activedescendant",
      screen.getAllByRole("option")[1].id,
    );
    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Cutlery" }),
    );
  });

  it("lets ArrowUp move the highlight back so the reader can correct an overshoot", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups"), stub("Cutlery")]);
    render(<ProductCombobox {...baseProps} />);
    const input = screen.getByRole("combobox");

    await user.type(input, "la");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowUp}");
    expect(input).toHaveAttribute(
      "aria-activedescendant",
      screen.getAllByRole("option")[0].id,
    );

    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Latte cups" }),
    );
  });

  it("closes the list when the page scrolls the input away, but not when the list itself scrolls", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups")]);
    render(<ProductCombobox {...baseProps} />);
    const input = screen.getByRole("combobox");
    let top = 100;
    vi.spyOn(input, "getBoundingClientRect").mockImplementation(
      () =>
        ({ top, bottom: top + 40, left: 0, right: 200, width: 200 }) as DOMRect,
    );
    await user.type(input, "la");
    const list = await screen.findByRole("listbox");
    await nextFrame();

    fireEvent.scroll(list);
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    top = 60;
    fireEvent.scroll(document.body);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("keeps the list and the typed text when a scroll leaves the input where it was", async () => {
    // A scroll event is delivered a frame after the layout move that caused
    // it — a sheet settling under the box, a focus scroll-into-view — so it
    // can reach the listener of a list that opened after the move. The input
    // has not budged, and wiping what the reader typed for it made the list
    // vanish under a correct query.
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups")]);
    render(<ProductCombobox {...baseProps} />);
    const input = screen.getByRole("combobox");
    await user.type(input, "la");
    await screen.findByRole("listbox");

    fireEvent.scroll(document);

    expect(input).toHaveValue("la");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("keeps the list through the scroll events of a sheet still moving, and after it rests", async () => {
    // A sheet slides in with the focus already in it, so the browser scrolls
    // the document to the input and takes that back frame by frame as the
    // sheet stops overflowing it. Real scroll events and a real move, with
    // nobody scrolling; a box filled at machine speed has its list open by
    // then. A scroll of the sheet must not wipe the typed text, and neither may
    // the next scroll event on the form at rest, against the place the list had
    // opened at.
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups")]);
    render(<ProductCombobox {...baseProps} />);
    const input = screen.getByRole("combobox");
    let top = 303;
    vi.spyOn(input, "getBoundingClientRect").mockImplementation(
      () =>
        ({ top, bottom: top + 40, left: 0, right: 200, width: 200 }) as DOMRect,
    );
    await user.type(input, "la");
    await screen.findByRole("listbox");

    top = 302;
    await nextFrame();
    top = 301;
    fireEvent.scroll(document);
    expect(input).toHaveValue("la");

    top = 300;
    await nextFrame();
    await nextFrame();
    fireEvent.scroll(document);

    expect(input).toHaveValue("la");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("closes the list on the first real scroll after the sheet came to rest", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups")]);
    render(<ProductCombobox {...baseProps} />);
    const input = screen.getByRole("combobox");
    let top = 303;
    vi.spyOn(input, "getBoundingClientRect").mockImplementation(
      () =>
        ({ top, bottom: top + 40, left: 0, right: 200, width: 200 }) as DOMRect,
    );
    await user.type(input, "la");
    await screen.findByRole("listbox");
    top = 300;
    await nextFrame();
    await nextFrame();

    top = 240;
    fireEvent.scroll(document.body);

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("carries the list along when the input moves with no scroll", async () => {
    // The list is fixed against the input's rect in the viewport. Read once
    // on a moving sheet, that rect left it about 90 px off the input.
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups")]);
    render(<ProductCombobox {...baseProps} />);
    const input = screen.getByRole("combobox");
    let top = 210;
    vi.spyOn(input, "getBoundingClientRect").mockImplementation(
      () =>
        ({ top, bottom: top + 40, left: 0, right: 200, width: 200 }) as DOMRect,
    );
    await user.type(input, "la");
    const list = await screen.findByRole("listbox");
    const panel = () => list.closest<HTMLElement>('[style*="position: fixed"]');
    expect(panel()).toHaveStyle({ top: "254px" });

    top = 300;
    await nextFrame();

    expect(panel()).toHaveStyle({ top: "344px" });
  });

  it("opens a caller's 'nothing found' panel upwards when it has no room below", async () => {
    // The panel holds a form. A one-line message fits into the room left under
    // the box; the form does not, and its button would be out of sight.
    const user = userEvent.setup();
    search.mockResolvedValue([]);
    render(
      <ProductCombobox
        {...baseProps}
        renderNoResults={(query) => <button type="button">Add {query}</button>}
      />,
    );
    const input = screen.getByRole("combobox");
    const bottom = window.innerHeight - 130;
    vi.spyOn(input, "getBoundingClientRect").mockImplementation(
      () =>
        ({
          top: bottom - 40,
          bottom,
          left: 0,
          right: 200,
          width: 200,
        }) as DOMRect,
    );

    await user.type(input, "la");
    const add = await screen.findByRole("button", { name: "Add la" });

    const panel = add.closest<HTMLElement>('[style*="position: fixed"]');
    expect(panel?.style.bottom).not.toBe("");
    expect(panel?.style.top).toBe("");
  });

  it("keeps the typed text when the box scrolls its own long text sideways", async () => {
    // A name too long for the box scrolls inside it when the focus comes
    // back — after a refused "add as new", say. That is not the page moving
    // under the list, and it must not wipe the name the reader has to fix.
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups")]);
    render(<ProductCombobox {...baseProps} />);
    const input = screen.getByRole("combobox");
    await user.type(input, "la");
    await screen.findByRole("listbox");

    fireEvent.scroll(input);

    expect(input).toHaveValue("la");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("prints a chosen SKU but not the random code the server mints", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([
      { ...stub("Candle wax"), sku: "WAX-01" },
      { ...stub("Wick"), sku: "STM-9240FF63" },
    ]);
    render(<ProductCombobox {...baseProps} />);

    await user.type(screen.getByRole("combobox"), "wa");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));

    expect(screen.getByText("WAX-01")).toBeInTheDocument();
    expect(screen.queryByText("STM-9240FF63")).not.toBeInTheDocument();
  });

  it("tells same-named products apart once their generated SKUs are hidden", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([
      {
        ...stub("Soy wax"),
        product_template_id: "tpl-46fb19e8",
        sku: "STM-AC6B673D",
      },
      {
        ...stub("Soy wax"),
        product_template_id: "tpl-43bdfb86",
        sku: "STM-E877A5FD",
        brand: "Second brand",
      },
      { ...stub("Wick"), sku: "STM-9240FF63" },
    ]);
    render(<ProductCombobox {...baseProps} />);

    await user.type(screen.getByRole("combobox"), "so");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));

    const [first, second, wick] = screen.getAllByRole("option");
    expect(first).toHaveTextContent("#fb19e8");
    expect(second).toHaveTextContent("Second brand");
    expect(second).toHaveTextContent("#bdfb86");
    expect(first.textContent).not.toBe(second.textContent);
    // A product nobody else shares the name with stays clean.
    expect(wick).not.toHaveTextContent("#");
  });

  it("closes on Escape and selects nothing", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups")]);
    render(<ProductCombobox {...baseProps} />);

    await user.type(screen.getByRole("combobox"), "la");
    await waitFor(() =>
      expect(screen.getByRole("listbox")).toBeInTheDocument(),
    );

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("brings the add-as-new panel back when the box is focused again", async () => {
    // A name typed for a new product survives Escape and a click away; coming
    // back to the box is how the reader finds its "add as new" row again.
    const user = userEvent.setup();
    search.mockResolvedValue([]);
    render(
      <>
        <ProductCombobox
          {...baseProps}
          renderNoResults={(query) => <p>{`add ${query}`}</p>}
        />
        <button type="button">elsewhere</button>
      </>,
    );

    await user.type(screen.getByRole("combobox"), "Boczek");
    expect(await screen.findByText("add Boczek")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "elsewhere" }));
    expect(screen.queryByText("add Boczek")).not.toBeInTheDocument();

    act(() => screen.getByRole("combobox").focus());

    expect(await screen.findByText("add Boczek")).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveValue("Boczek");
  });

  it("keeps the typed name when Escape closes the list", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups")]);
    render(<ProductCombobox {...baseProps} />);

    await user.type(screen.getByRole("combobox"), "la");
    await waitFor(() =>
      expect(screen.getByRole("listbox")).toBeInTheDocument(),
    );

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveValue("la");

    await user.type(screen.getByRole("combobox"), "t");
    await waitFor(() =>
      expect(screen.getByRole("listbox")).toBeInTheDocument(),
    );
  });

  it("draws the list in a portal over the input's viewport position", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups")]);
    render(<ProductCombobox {...baseProps} />);

    await user.type(screen.getByRole("combobox"), "la");
    await waitFor(() =>
      expect(screen.getByRole("listbox")).toBeInTheDocument(),
    );

    const list = screen
      .getByRole("listbox")
      .closest<HTMLElement>("[data-line-item-dropdown]")!;
    // Portalled to body, positioned fixed against the input — a modal's
    // overflow-y-auto cannot clip it.
    expect(list.style.position).toBe("fixed");
    expect(list).toHaveStyle({ pointerEvents: "auto" });
    expect(list.ownerDocument.body.contains(list)).toBe(true);
  });

  it("tells assistive tech that a list is open and which row is active", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups")]);
    render(<ProductCombobox {...baseProps} />);

    const input = screen.getByRole("combobox");
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(input).toHaveAttribute("aria-autocomplete", "list");

    await user.type(input, "la");
    await waitFor(() =>
      expect(screen.getByRole("listbox")).toBeInTheDocument(),
    );
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(input).toHaveAttribute(
      "aria-controls",
      screen.getByRole("listbox").id,
    );
  });

  it("shows the picked product and calls onClear", async () => {
    const onClear = vi.fn();
    render(
      <ProductCombobox
        {...baseProps}
        value={stub("Latte cups")}
        onClear={onClear}
      />,
    );
    expect(screen.getByText("Latte cups")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /clear/i }));
    expect(onClear).toHaveBeenCalled();
  });

  it("hands a query with no matches to renderNoResults so the caller can create", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([]);
    const renderEmpty = vi.fn(() => <div>Nothing found</div>);
    render(<ProductCombobox {...baseProps} renderNoResults={renderEmpty} />);

    await user.type(screen.getByRole("combobox"), "nowy");
    await waitFor(() =>
      expect(screen.getByText("Nothing found")).toBeInTheDocument(),
    );
    expect(renderEmpty).toHaveBeenCalledWith("nowy", expect.any(Function));
  });

  it("says no results found when a finished search matches nothing", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([]);
    render(<ProductCombobox {...baseProps} />);

    await user.type(screen.getByRole("combobox"), "zz");
    expect(await screen.findByText('No results for "zz"')).toBeInTheDocument();
  });

  it("says the search failed, and offers no create, when the request is refused", async () => {
    const user = userEvent.setup();
    search.mockRejectedValue(new Error("422"));
    const renderEmpty = vi.fn(() => <div>Nothing found</div>);
    render(<ProductCombobox {...baseProps} renderNoResults={renderEmpty} />);

    await user.type(screen.getByRole("combobox"), "zz");

    expect(await screen.findByRole("alert")).toHaveTextContent("Search failed");
    expect(screen.queryByText('No results for "zz"')).not.toBeInTheDocument();
    expect(screen.queryByText("Nothing found")).not.toBeInTheDocument();
  });

  it("counts a character above U+FFFF once, so one emoji sends no search, draws no alert and still offers to create it", async () => {
    // The endpoint counts code points: one emoji is one, so a gate on the
    // string's UTF-16 length would send it and be answered with a refusal.
    fakeClock();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    search.mockResolvedValue([]);
    const renderEmpty = vi.fn(() => <div>Nothing found</div>);
    render(<ProductCombobox {...baseProps} renderNoResults={renderEmpty} />);

    await user.type(screen.getByRole("combobox"), "🍎");
    await passTime(400);

    expect(search).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // Too short to search is no reason to refuse the name: a one-character
    // name is a valid product, and the panel is the only way to create it.
    expect(renderEmpty).toHaveBeenLastCalledWith("🍎", expect.any(Function));
    expect(screen.getByText("Nothing found")).toBeInTheDocument();
  });

  it("keeps the focus in the box when Try again is pressed, so typing and Escape still reach it", async () => {
    const user = userEvent.setup();
    search.mockRejectedValueOnce(new Error("503"));
    search.mockResolvedValue([stub("Zzz")]);
    render(<ProductCombobox {...baseProps} />);

    await user.type(screen.getByRole("combobox"), "zz");
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByRole("option");

    expect(screen.getByRole("combobox")).toHaveFocus();
  });

  it("asks again with the same text when Try again is pressed after a failure", async () => {
    const user = userEvent.setup();
    search.mockRejectedValueOnce(new Error("503"));
    search.mockResolvedValue([stub("Zzz")]);
    render(<ProductCombobox {...baseProps} />);

    await user.type(screen.getByRole("combobox"), "zz");
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("option")).toHaveTextContent("Zzz");
    expect(search).toHaveBeenCalledTimes(2);
    expect(search).toHaveBeenLastCalledWith("zz");
  });

  it("still offers the create panel under results when the text runs past the search limit and no result is that name", async () => {
    const opening = "a".repeat(100);
    search.mockResolvedValue([stub(`${opening}-red`)]);
    render(
      <ProductCombobox
        {...baseProps}
        renderNoResults={() => <div>Nothing found</div>}
      />,
    );

    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: `${opening}-blue` },
    });

    expect(await screen.findByText("Nothing found")).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  it("keeps a panel that creates nothing off a list of matches", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Peklosól")]);
    render(
      <ProductCombobox
        {...baseProps}
        renderNoResults={() => <div>Nothing found</div>}
      />,
    );

    await user.type(screen.getByRole("combobox"), "Sól");
    await screen.findByRole("option");

    expect(screen.queryByText("Nothing found")).not.toBeInTheDocument();
  });

  it("offers no create panel under results when the long text is exactly a listed product", async () => {
    const name = "a".repeat(120);
    search.mockResolvedValue([stub(name)]);
    render(
      <ProductCombobox
        {...baseProps}
        renderNoResults={() => <div>Nothing found</div>}
      />,
    );

    fireEvent.change(screen.getByRole("combobox"), { target: { value: name } });

    await screen.findByRole("option");
    expect(screen.queryByText("Nothing found")).not.toBeInTheDocument();
  });

  it("marks the empty panel as an open suggestion list", async () => {
    // With nothing found the panel carries no listbox role, so the marker is
    // the only thing that tells a surrounding sheet a list is open.
    const user = userEvent.setup();
    search.mockResolvedValue([]);
    render(<ProductCombobox {...baseProps} />);

    await user.type(screen.getByRole("combobox"), "zz");
    await screen.findByText('No results for "zz"');

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(document.querySelector("[data-line-item-dropdown]")).not.toBeNull();
  });

  it("closes the empty panel on the first Escape and the sheet on the next", async () => {
    // The sheet's capture-phase handler runs before the picker's own, so an
    // Escape aimed at the empty panel must not close the sheet, or raise its
    // discard question, while the panel stayed open.
    const user = userEvent.setup();
    const onClose = vi.fn();
    search.mockResolvedValue([]);
    render(
      <Sheet open={true} onClose={onClose}>
        <ProductCombobox {...baseProps} />
      </Sheet>,
    );

    await user.type(screen.getByRole("combobox"), "zz");
    await screen.findByText('No results for "zz"');

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText('No results for "zz"')).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes its panel when focus leaves, so Escape reaches the sheet", async () => {
    // The panel must not outlive the focus: Escape from another field has to
    // reach the sheet, not a list nobody is typing in.
    const user = userEvent.setup();
    const onClose = vi.fn();
    search.mockResolvedValue([stub("Widget")]);
    render(
      <Sheet open={true} onClose={onClose}>
        <ProductCombobox {...baseProps} />
        <input aria-label="Notes" />
      </Sheet>,
    );

    await user.type(screen.getByRole("combobox"), "wi");
    await screen.findByRole("listbox");

    await user.click(screen.getByLabelText("Notes"));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the text and brings the panel back when the box is typed in again", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Widget")]);
    render(
      <div>
        <ProductCombobox {...baseProps} />
        <input aria-label="Notes" />
      </div>,
    );
    const box = screen.getByRole("combobox");

    await user.type(box, "wi");
    await screen.findByRole("listbox");
    await user.click(screen.getByLabelText("Notes"));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(box).toHaveValue("wi");

    await user.click(box);
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
  });

  it("closes its panel on a press outside, and not on a pick inside it", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Widget")]);
    render(
      <div>
        <ProductCombobox {...baseProps} />
        <p>elsewhere</p>
      </div>,
    );

    await user.type(screen.getByRole("combobox"), "wi");
    await screen.findByRole("listbox");
    await user.click(screen.getByText("elsewhere"));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    await user.clear(screen.getByRole("combobox"));
    await user.type(screen.getByRole("combobox"), "wid");
    await user.click(await screen.findByRole("option", { name: /Widget/ }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("keeps the searching state distinct from an empty result", async () => {
    vi.useFakeTimers();
    let resolveSearch!: (value: ProductComboboxOption[]) => void;
    search.mockImplementation(
      () =>
        new Promise<ProductComboboxOption[]>((resolve) => {
          resolveSearch = resolve;
        }),
    );
    render(<ProductCombobox {...baseProps} />);

    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "la" },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(251);
    });

    expect(screen.getByText("Searching…")).toBeInTheDocument();
    expect(screen.queryByText(/No results/)).not.toBeInTheDocument();

    await act(async () => {
      resolveSearch([]);
      await Promise.resolve();
    });
    expect(screen.getByText('No results for "la"')).toBeInTheDocument();
    vi.useRealTimers();
  });
});

describe("ProductCombobox — keyboard and focus", () => {
  it("scrolls the row the arrows reach into the panel", async () => {
    const scrolled = watchScrolling();
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups"), stub("Cutlery")]);
    render(<ProductCombobox {...baseProps} />);
    await user.type(screen.getByRole("combobox"), "la");
    const rows = await screen.findAllByRole("option");
    expect(scrolled).toEqual([]);

    await user.keyboard("{ArrowDown}{ArrowDown}");

    expect(scrolled).toEqual(rows);
  });

  function Picker({ withCreate = false }: { withCreate?: boolean }) {
    const [value, setValue] = useState<ProductComboboxOption | null>(null);
    return (
      <form>
        <ProductCombobox
          value={value}
          onSelect={setValue}
          onClear={() => setValue(null)}
          search={search}
          renderNoResults={
            withCreate
              ? () => (
                  <div>
                    <button type="button">Add as new</button>
                  </div>
                )
              : undefined
          }
        />
        <input aria-label="Next field" />
      </form>
    );
  }

  it("keeps the focus on the field after a product is picked", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups")]);
    render(<Picker />);
    const input = screen.getByRole("combobox");

    await user.type(input, "la");
    await user.click(await screen.findByRole("option", { name: /Latte cups/ }));

    expect(input).toHaveValue("Latte cups");
    expect(document.activeElement).toBe(input);
  });

  it("keeps the focus on the field when a product is picked with Enter", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([stub("Latte cups")]);
    render(<Picker />);
    const input = screen.getByRole("combobox");

    await user.type(input, "la");
    await screen.findByRole("option");
    await user.keyboard("{ArrowDown}{Enter}");

    expect(input).toHaveValue("Latte cups");
    expect(document.activeElement).toBe(input);
  });

  it("reaches the add-as-new button with Tab, and leaves the field with the next Tab", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([]);
    render(<Picker withCreate />);
    const input = screen.getByRole("combobox");

    await user.type(input, "nowy");
    const add = await screen.findByRole("button", { name: "Add as new" });

    await user.tab();
    expect(document.activeElement).toBe(add);

    await user.tab();
    expect(document.activeElement).toBe(input);
    expect(screen.queryByRole("button", { name: "Add as new" })).toBeNull();

    await user.tab();
    expect(document.activeElement).toBe(screen.getByLabelText("Next field"));
  });

  it("goes back from the add-as-new button to the field with Shift+Tab", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue([]);
    render(<Picker withCreate />);
    const input = screen.getByRole("combobox");

    await user.type(input, "nowy");
    await screen.findByRole("button", { name: "Add as new" });
    await user.tab();
    await user.tab({ shift: true });

    expect(document.activeElement).toBe(input);
  });
});
