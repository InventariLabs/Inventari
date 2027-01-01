import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@/test/utils";
import { withLanguage } from "@/test/mocks/i18n";
import userEvent from "@testing-library/user-event";
import { LineItemRow } from "./LineItemRow";
import type { LineItem, LineItemProduct, LineItemsEditorLabels } from "./types";

const makeLabels = (): LineItemsEditorLabels => ({
  lines: "Lines",
  addLine: "Add Line",
  scanOpen: "Scan",
  scanClose: "Close scan",
  scanHint: "Point camera at barcode",
  torchOn: "Torch on",
  torchOff: "Torch off",
  emptyHint: "Search for existing items",
  item: "Item",
  quantity: "Quantity",
  unitColumn: "Unit",
  unitPrice: "Unit Price",
  lineValue: "Net Value",
  taxRate: "VAT %",
  removeLine: "Remove line",
  clearProduct: "Clear",
  noResults: "No results found",
  adHocBadge: "Ad-hoc",
  adHocBadgeTooltip: "Free-text line, not linked to a product",
  showOptionalFields: "More fields",
  hideOptionalFields: "Fewer fields",
  consolidate: "Consolidate",
  batchNumber: "Batch Number",
  serialNumber: "Serial Number",
  expiryDate: "Expiry Date",
  expiryFieldHiddenHint: "Hidden",
  showExpiryField: "Add Expiry Date",
  hideExpiryField: "Hide Expiry Date",
  notes: "Notes",
  subtotal: "Net",
  taxAmount: "VAT",
  total: "Gross",
});

const makeLine = (overrides: Partial<LineItem> = {}): LineItem => ({
  key: "k1",
  name: "Piwo Tyskie",
  sku: "WH-00702",
  barcode: "5901234567890",
  brand: "Tyskie",
  quantity: 6,
  uom_id: "uom-pcs",
  ...overrides,
});

const makeProps = () => ({
  index: 0,
  mode: "document" as const,
  features: {},
  labels: makeLabels(),
  search: {
    results: [] as LineItemProduct[],
    isLoading: false,
    error: null,
    onQuery: vi.fn(),
    onClear: vi.fn(),
  },
  renderUomSelect: () => null,
  gridClass: "xl:grid-cols-[minmax(0,1fr)_110px_100px_40px_20px]",
  isOptionalExpanded: false,
  dateLang: "en",
  onToggleOptional: vi.fn(),
  onUpdate: vi.fn(),
  onRemove: vi.fn(),
  onSelectProduct: vi.fn(),
  rowTestId: "document-line-card-layout-0",
  optionalPanelTestId: "document-line-optional-panel-0",
});

describe("LineItemRow — collapsed", () => {
  it("shows SKU, barcode, name and brand for a linked product", () => {
    const props = makeProps();
    render(<LineItemRow {...props} line={makeLine({ item_id: "item-1" })} />);
    expect(screen.getByText(/WH-00702/)).toBeInTheDocument();
    expect(screen.getByText(/5901234567890/)).toBeInTheDocument();
    expect(screen.getByText(/Piwo Tyskie/)).toBeInTheDocument();
    expect(screen.getAllByText(/Tyskie/).length).toBeGreaterThanOrEqual(1);
  });

  it("shows name input when no product is linked (free-text line)", () => {
    const props = makeProps();
    render(
      <LineItemRow
        {...props}
        line={makeLine({ sku: undefined, barcode: undefined })}
      />,
    );
    expect(screen.getByRole("combobox")).toBeInTheDocument();
  });

  it("names the product input after its label, not just its placeholder", () => {
    // A placeholder disappears on the first keystroke; the product field is
    // how a free-text line says what it is, so it carries its own name.
    const props = makeProps();
    render(
      <LineItemRow
        {...props}
        line={makeLine({ sku: undefined, barcode: undefined })}
      />,
    );
    expect(screen.getByRole("combobox", { name: "Item" })).toBeInTheDocument();
  });

  it("renders the ad-hoc badge on a free-text line (no item_id or product_template_id)", () => {
    const props = makeProps();
    render(
      <LineItemRow
        {...props}
        line={makeLine({ sku: undefined, barcode: undefined })}
      />,
    );
    expect(screen.getByTestId("line-item-adhoc-badge-0")).toBeInTheDocument();
    expect(screen.getByTestId("line-item-adhoc-badge-0")).toHaveTextContent(
      "Ad-hoc",
    );
  });

  it("keeps the ad-hoc badge off a free-text line with no name yet", () => {
    // An empty row is not a line typed in by hand: the badge belongs to an
    // actual free-text name, not to the blank row a new editor opens with.
    const props = makeProps();
    render(
      <LineItemRow
        {...props}
        line={makeLine({ name: "", sku: undefined, barcode: undefined })}
      />,
    );
    expect(
      screen.queryByTestId("line-item-adhoc-badge-0"),
    ).not.toBeInTheDocument();
  });

  it("keeps the ad-hoc badge off a line whose name is only whitespace", () => {
    const props = makeProps();
    render(
      <LineItemRow
        {...props}
        line={makeLine({ name: "   ", sku: undefined, barcode: undefined })}
      />,
    );
    expect(
      screen.queryByTestId("line-item-adhoc-badge-0"),
    ).not.toBeInTheDocument();
  });

  it("does NOT render the ad-hoc badge when a product is linked", () => {
    const props = makeProps();
    render(
      <LineItemRow
        {...props}
        line={makeLine({ item_id: "item-1", product_template_id: "pt-1" })}
      />,
    );
    expect(
      screen.queryByTestId("line-item-adhoc-badge-0"),
    ).not.toBeInTheDocument();
  });

  it("keeps free-text name editable and reports keystrokes", async () => {
    const props = makeProps();
    const user = userEvent.setup();
    const { rerender } = render(
      <LineItemRow {...props} line={makeLine({ name: "" })} />,
    );
    await user.type(screen.getByRole("combobox"), "W");
    expect(props.onUpdate).toHaveBeenCalledWith({ name: "W" });
    rerender(<LineItemRow {...props} line={makeLine({ name: "W" })} />);
    await user.type(screen.getByRole("combobox"), "i");
    expect(props.onUpdate).toHaveBeenCalledWith({ name: "Wi" });
    expect(props.search.onQuery).toHaveBeenCalledWith("Wi");
  });

  it("shows quantity input with the line quantity", () => {
    const props = makeProps();
    render(<LineItemRow {...props} line={makeLine()} />);
    expect(screen.getByDisplayValue("6")).toBeInTheDocument();
  });

  it("keeps a fraction typed character by character — the dot step reports empty, not zero", () => {
    // While "12.5" is typed into a number field, the browser
    // reports "1", "12", "" (the incomplete "12."), "12.5" — one change
    // event per keystroke. The row must not answer the "" with Number("") === 0,
    // which would rewrite the field to "0" and drop the dot the reader is still
    // holding: the line keeps the quantity 12.5 as typed.
    const props = makeProps();
    render(<LineItemRow {...props} line={makeLine({ quantity: 12 })} />);
    const field = screen.getByRole("spinbutton", { name: "Quantity" });

    fireEvent.change(field, { target: { value: "1" } });
    fireEvent.change(field, { target: { value: "12" } });
    expect(props.onUpdate).toHaveBeenCalledWith({ quantity: 12 });

    fireEvent.change(field, { target: { value: "" } });
    expect(field).toHaveValue(null);
    expect(props.onUpdate).not.toHaveBeenCalledWith({ quantity: 0 });

    fireEvent.change(field, { target: { value: "12.5" } });
    expect(props.onUpdate).toHaveBeenCalledWith({ quantity: 12.5 });
    expect(field).toHaveValue(12.5);
  });

  it("does NOT show unit price when valueFields is off", () => {
    const props = makeProps();
    render(<LineItemRow {...props} line={makeLine()} />);
    expect(screen.queryByText(/Unit Price/i)).not.toBeInTheDocument();
  });

  it("shows unit price when valueFields is on", () => {
    const props = makeProps();
    render(
      <LineItemRow
        {...props}
        features={{ valueFields: true }}
        line={makeLine({ unit_price: "18.50" })}
      />,
    );
    expect(screen.getAllByText(/Unit Price/i)[0]).toBeInTheDocument();
  });

  it("gives the price its own row on a phone, clear of its unit", () => {
    const props = makeProps();
    render(
      <LineItemRow
        {...props}
        features={{ valueFields: true }}
        line={makeLine({ unit_price: "4200" })}
      />,
    );
    // The second price field is the narrow layout's.
    const [, narrow] = screen.getAllByLabelText("Unit Price");
    expect(narrow.closest(".field-row > *")).toHaveClass(
      "col-span-2",
      "sm:col-span-1",
    );
  });

  it("takes a price with the decimal comma a line editor's reader types", async () => {
    await withLanguage("pl", async () => {
      const props = makeProps();
      render(
        <LineItemRow
          {...props}
          features={{ valueFields: true }}
          line={makeLine({ uom_id: null, unit_price: "0.125" })}
        />,
      );

      const price = screen.getAllByLabelText("Unit Price")[0];
      expect(price).toHaveValue("0,125");

      fireEvent.change(price, { target: { value: "0,01998" } });

      expect(props.onUpdate).toHaveBeenCalledWith({
        unit_price: "0.01998",
      });
    });
  });

  it("calls onRemove from the delete button", async () => {
    const props = makeProps();
    const user = userEvent.setup();
    render(<LineItemRow {...props} line={makeLine()} />);
    await user.click(
      screen.getAllByRole("button", { name: /remove line/i })[0],
    );
    expect(props.onRemove).toHaveBeenCalledOnce();
  });
});

describe("LineItemRow — product search", () => {
  const results: LineItemProduct[] = [
    {
      product_template_id: "pt-1",
      name: "Existing Widget",
      sku: "SKU-1",
      barcode: "123456",
      brand: "ACME",
      image_url: null,
      uom_id: null,
    },
    {
      product_template_id: "pt-2",
      name: "Other Widget",
      sku: null,
      barcode: null,
      brand: null,
      image_url: null,
      uom_id: null,
    },
  ];

  it("selects a product via mouse click", async () => {
    const props = makeProps();
    props.search.results = results;
    const user = userEvent.setup();
    render(<LineItemRow {...props} line={makeLine({ name: "Wid" })} />);
    const input = screen.getByRole("combobox");
    await user.click(input);
    await user.click(screen.getByText("Existing Widget"));
    expect(props.onSelectProduct).toHaveBeenCalledWith(results[0], true);
    expect(props.search.onClear).toHaveBeenCalled();
  });

  it("selects a product via keyboard navigation (ArrowDown + Enter)", async () => {
    const props = makeProps();
    props.search.results = results;
    const user = userEvent.setup();
    render(<LineItemRow {...props} line={makeLine({ name: "Wid" })} />);
    const input = screen.getByRole("combobox");
    await user.click(input);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(props.onSelectProduct).toHaveBeenCalledWith(results[1], true);
  });

  it("counts the first match as picked once the arrows went back to it", async () => {
    const props = makeProps();
    props.search.results = results;
    const user = userEvent.setup();
    render(<LineItemRow {...props} line={makeLine({ name: "Wid" })} />);
    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{ArrowDown}{ArrowUp}{Enter}");
    expect(props.onSelectProduct).toHaveBeenCalledWith(results[0], true);
  });

  it("takes the first match on Enter when the arrows were not used", async () => {
    const props = makeProps();
    props.search.results = results;
    const user = userEvent.setup();
    render(<LineItemRow {...props} line={makeLine({ name: "Wid" })} />);
    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{Enter}");
    // The list put that row first; the person entered what they typed.
    expect(props.onSelectProduct).toHaveBeenCalledWith(results[0], false);
  });

  it("clears the search on Escape", async () => {
    const props = makeProps();
    props.search.results = results;
    const user = userEvent.setup();
    render(<LineItemRow {...props} line={makeLine({ name: "Wid" })} />);
    const input = screen.getByRole("combobox");
    await user.click(input);
    await user.keyboard("{Escape}");
    expect(props.search.onClear).toHaveBeenCalled();
  });

  it("closes the no-results panel on Escape instead of leaving the press to the sheet", async () => {
    // With nothing found, the panel holds no listbox and the input's handler
    // returned early: the press travelled to the sheet, which asked its
    // discard question while the panel stayed open.
    const props = makeProps();
    const user = userEvent.setup();
    render(<LineItemRow {...props} line={makeLine({ name: "zzzz" })} />);
    const input = screen.getByRole("combobox");
    await user.click(input);
    expect(screen.getByText("No results found")).toBeInTheDocument();

    await user.keyboard("{Escape}");

    expect(screen.queryByText("No results found")).not.toBeInTheDocument();
    expect(props.search.onClear).toHaveBeenCalled();
  });

  it("closes the results panel rather than swapping in the empty one", async () => {
    // Escape must not clear the results, or the panel — still open — redraw
    // as "No results found". The first press belongs to the panel, and the
    // panel is what it closes.
    const props = makeProps();
    props.search.results = results;
    const user = userEvent.setup();
    render(<LineItemRow {...props} line={makeLine({ name: "Wid" })} />);
    const input = screen.getByRole("combobox");
    await user.click(input);
    expect(screen.getByText("Existing Widget")).toBeInTheDocument();

    await user.keyboard("{Escape}");

    expect(screen.queryByText("Existing Widget")).not.toBeInTheDocument();
    expect(screen.queryByText("No results found")).not.toBeInTheDocument();
  });

  it("reopens the picker when typing resumes after Escape", async () => {
    // Escape dismisses the panel while the input keeps the focus, and an
    // input that never lost it gets no second focus event: typing itself has
    // to bring the panel back.
    const props = makeProps();
    const user = userEvent.setup();
    const { rerender } = render(
      <LineItemRow {...props} line={makeLine({ name: "zz" })} />,
    );
    const input = screen.getByRole("combobox");
    await user.click(input);
    await user.keyboard("{Escape}");
    expect(screen.queryByText("No results found")).not.toBeInTheDocument();

    await user.type(input, "z");
    rerender(<LineItemRow {...props} line={makeLine({ name: "zzz" })} />);

    expect(screen.getByText("No results found")).toBeInTheDocument();
  });

  it("clears product link and metadata when the clear button is clicked", async () => {
    const props = makeProps();
    const user = userEvent.setup();
    render(
      <LineItemRow
        {...props}
        line={makeLine({ item_id: "item-1", product_template_id: "pt-1" })}
      />,
    );
    await user.click(screen.getByRole("button", { name: /clear/i }));
    expect(props.onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        item_id: null,
        product_template_id: null,
        sku: null,
        barcode: null,
        brand: null,
        image_url: null,
      }),
    );
  });
});

describe("LineItemRow — optional fields", () => {
  it("hides the optional panel when not expanded", () => {
    const props = makeProps();
    render(<LineItemRow {...props} line={makeLine()} />);
    expect(
      screen.queryByTestId("document-line-optional-panel-0"),
    ).not.toBeInTheDocument();
  });

  it("shows the picked batch and date on the line and in more fields", () => {
    const props = makeProps();
    const line = makeLine({
      item_id: "item-1",
      batch_number: "V-OLD",
      expiry_date: "2026-12-10",
    });
    const { rerender } = render(
      <LineItemRow
        {...props}
        features={{ optionalFields: true }}
        line={line}
      />,
    );
    expect(screen.getByText(/Batch Number: V-OLD/)).toBeInTheDocument();
    expect(screen.getByText(/Expiry Date:/)).toBeInTheDocument();

    rerender(
      <LineItemRow
        {...props}
        features={{ optionalFields: true }}
        isOptionalExpanded={true}
        line={line}
      />,
    );
    expect(screen.getByLabelText("Batch Number")).toHaveValue("V-OLD");
  });

  it("shows batch, serial and notes when expanded", () => {
    const props = makeProps();
    render(
      <LineItemRow
        {...props}
        isOptionalExpanded={true}
        features={{ optionalFields: true }}
        line={makeLine()}
      />,
    );
    expect(
      screen.getByTestId("document-line-optional-panel-0"),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Batch Number/i)[0]).toBeInTheDocument();
    expect(screen.getAllByText(/Serial Number/i)[0]).toBeInTheDocument();
    expect(screen.getAllByText(/Notes/i)[0]).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add Expiry Date" }),
    ).toBeInTheDocument();
  });

  it("uses the desktop grid class passed from the editor", () => {
    const props = makeProps();
    render(<LineItemRow {...props} line={makeLine()} />);
    expect(screen.getByTestId("document-line-card-layout-0")).toHaveClass(
      "xl:grid",
      "xl:grid-cols-[minmax(0,1fr)_110px_100px_40px_20px]",
    );
  });
});

describe("LineItemRow suggestion semantics", () => {
  it("announces the suggestion list and the highlighted entry", async () => {
    // The list rendered and the arrow keys moved through it, but a screen
    // reader was never told it existed, let alone which row was current.
    const user = userEvent.setup();
    const product = (id: string, name: string): LineItemProduct => ({
      product_template_id: id,
      name,
      sku: null,
      barcode: null,
      brand: null,
      uom_id: null,
      image_url: null,
    });
    render(
      <LineItemRow
        {...makeProps()}
        line={makeLine({ name: "MacBook" })}
        search={{
          results: [
            product("pt-1", "MacBook Pro"),
            product("pt-2", "MacBook Air"),
          ],
          isLoading: false,
          error: null,
          onQuery: vi.fn(),
          onClear: vi.fn(),
        }}
      />,
    );

    const input = screen.getByRole("combobox");
    expect(input).toHaveAttribute("aria-autocomplete", "list");

    await user.click(input);
    expect(input).toHaveAttribute("aria-expanded", "true");

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(input).toHaveAttribute(
      "aria-controls",
      screen.getByRole("listbox").id,
    );

    // The first match is highlighted before any key is pressed.
    expect(input).toHaveAttribute("aria-activedescendant", options[0].id);
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowDown}");
    expect(input).toHaveAttribute("aria-activedescendant", options[1].id);
    expect(options[1]).toHaveAttribute("aria-selected", "true");
  });
});

describe("LineItemRow — the labels travel with the suggestions", () => {
  it("prints the best-before and the shelf with their labels, not bare", async () => {
    // The row is the component that owns the labels, and the dropdown only
    // knows what it is handed. A test passing labels straight to the
    // dropdown could not see the row drop them on the floor — a date
    // rendered bare, indistinguishable from a number typed into the name.
    const user = userEvent.setup();
    const props = makeProps();
    props.labels = {
      ...props.labels,
      inStock: "In stock",
      expiryLabel: "Expiry date",
      storageLabel: "Location",
    };
    props.search.results = [
      {
        product_template_id: "pt-1",
        item_id: "item-1",
        name: "Yogurt",
        sku: null,
        barcode: null,
        brand: null,
        image_url: null,
        uom_id: null,
        available_quantity: 4,
        expiry_date: "2026-12-01",
        location_name: "Regal — Shelf A",
      },
    ];

    render(<LineItemRow {...props} line={makeLine({ name: "Yog" })} />);
    await user.click(screen.getByRole("combobox"));

    expect(screen.getByText(/expiry date: 2026-12-01/i)).toBeInTheDocument();
    expect(screen.getByText(/location: regal — shelf a/i)).toBeInTheDocument();
    expect(screen.getByText(/in stock: 4/i)).toBeInTheDocument();
  });
});

describe("LineItemRow — the blur grace timer", () => {
  it("takes the timer back when the row goes away inside the window", () => {
    // The 200 ms blur grace exists so a click on a dropdown option lands
    // before the list closes. Scheduled from an event handler, nobody owned
    // its id: a row removed inside the window fired its state set on a dead
    // component, and vitest reported an unhandled error after teardown —
    // green tests, exit 1.
    const setTimeoutSpy = vi.spyOn(window, "setTimeout");
    const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");
    const props = makeProps();
    const { unmount } = render(
      <LineItemRow
        {...props}
        line={makeLine({ sku: undefined, barcode: undefined })}
      />,
    );

    const name = screen.getByRole("combobox");
    // Called the way the browser would call it — through the handler React
    // binds to the element. The synthetic focusin/focusout dance is jsdom
    // theatre: the contract under test is what onBlur schedules and what
    // unmount takes back.
    const reactPropsKey = Object.keys(name).find((k) =>
      k.startsWith("__reactProps"),
    ) as keyof HTMLElement;
    (name[reactPropsKey] as { onBlur?: () => void }).onBlur?.();

    // Under vitest's jsdom environment a scheduled timer comes back as a
    // Node Timeout object, not a numeric id — compare the handles the spy
    // handed out with the ones clearTimeout received, not their types.
    const scheduled = setTimeoutSpy.mock.results.map((entry) => entry.value);
    expect(scheduled.length).toBeGreaterThan(0);

    unmount();

    const cleared = clearTimeoutSpy.mock.calls.flat();
    for (const id of scheduled) {
      expect(cleared, "a timer outlived the row").toContain(id);
    }
  });
});

describe("LineItemRow — focus returning inside the blur grace window", () => {
  // Picking an option blurs the input; the row is then cleared and typed into
  // again. On a slow machine the first blur's timer is still pending when the
  // focus comes back. It must not fire after it and close the panel under the
  // user's hands, with the input still focused.
  it("keeps the panel open when an earlier blur's timer fires after the focus came back", () => {
    vi.useFakeTimers();
    try {
      const props = makeProps();
      props.search.results = [
        { product_template_id: "tpl-1", name: "Ground cocoa" },
      ] as LineItemProduct[];
      render(
        <LineItemRow
          {...props}
          line={makeLine({ name: "Gr", sku: undefined, barcode: undefined })}
        />,
      );
      const name = screen.getByRole("combobox");

      fireEvent.focus(name);
      fireEvent.blur(name);
      fireEvent.focus(name);
      act(() => {
        vi.advanceTimersByTime(250);
      });

      expect(screen.getByText("Ground cocoa")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("LineItemRow — a line that opens with a typed name", () => {
  // A saved draft or a pasted list opens with names nobody has searched for
  // yet. The panel must not answer "No results found" on focus, and on a
  // receipt offer to make a product of a name the list may already hold.
  it("searches for its name when it gets the focus", async () => {
    const props = makeProps();
    const createNew = {
      label: (name: string) => `Add ${name}`,
      onCreate: vi.fn(),
    };
    render(
      <LineItemRow
        {...props}
        search={{ ...props.search, createNew }}
        line={makeLine({ name: "Widget", sku: undefined, barcode: undefined })}
      />,
    );

    await userEvent.click(screen.getByRole("combobox", { name: "Item" }));

    expect(props.search.onQuery).toHaveBeenCalledWith("Widget");
  });

  it("hands the typed name and its line to the offer", async () => {
    const props = makeProps();
    const onCreate = vi.fn();
    render(
      <LineItemRow
        {...props}
        search={{
          ...props.search,
          createNew: { label: (name) => `Add ${name}`, onCreate },
        }}
        line={makeLine({ name: "Widget ", sku: undefined, barcode: undefined })}
      />,
    );

    await userEvent.click(screen.getByRole("combobox", { name: "Item" }));
    await userEvent.click(screen.getByRole("button", { name: "Add Widget" }));

    expect(onCreate).toHaveBeenCalledWith("k1", "Widget");
  });
});

describe("LineItemRow — a name that is part of another product's", () => {
  const curingSalt: LineItemProduct = {
    product_template_id: "tpl-curing",
    name: "Peklosól",
    sku: null,
    barcode: null,
    brand: null,
    image_url: null,
    uom_id: null,
  };

  function setup({ name = "Sól", creates = true, isLoading = false } = {}) {
    const props = makeProps();
    const onCreate = vi.fn();
    const row = (results: LineItemProduct[]) => (
      <LineItemRow
        {...props}
        search={{
          ...props.search,
          results,
          isLoading,
          createNew: creates
            ? { label: (typed) => `Add ${typed}`, onCreate }
            : undefined,
        }}
        line={makeLine({ name, sku: undefined, barcode: undefined })}
      />
    );
    const view = render(row([curingSalt]));
    return {
      props,
      onCreate,
      show: (r: LineItemProduct[]) => view.rerender(row(r)),
    };
  }
  const field = () => screen.getByRole("combobox", { name: "Item" });

  it("ends the matches with the typed name as a new product", async () => {
    const { onCreate, props } = setup();
    await userEvent.click(field());
    const offer = screen.getByRole("option", { name: "Add Sól" });
    expect(screen.queryByText("No results found")).not.toBeInTheDocument();

    await userEvent.click(offer);

    expect(onCreate).toHaveBeenCalledWith("k1", "Sól");
    expect(props.onSelectProduct).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("takes the first match on Enter, and the offer after Arrow Down", async () => {
    const { onCreate, props } = setup();
    await userEvent.click(field());
    await userEvent.keyboard("{Enter}");
    expect(props.onSelectProduct).toHaveBeenCalledWith(curingSalt, false);
    expect(onCreate).not.toHaveBeenCalled();

    await userEvent.keyboard("{ArrowDown}");
    const offer = screen.getByRole("option", { name: "Add Sól" });
    expect(offer).toHaveAttribute("aria-selected", "true");
    expect(field()).toHaveAttribute("aria-activedescendant", offer.id);
    await userEvent.keyboard("{Enter}");
    expect(onCreate).toHaveBeenCalledWith("k1", "Sól");
    expect(props.onSelectProduct).toHaveBeenCalledTimes(1);
  });

  it("does not leave the highlight on a match that takes the offer's place", async () => {
    const { onCreate, props, show } = setup();
    await userEvent.click(field());
    await userEvent.keyboard("{ArrowDown}");
    fireEvent.focus(field());
    show([
      curingSalt,
      { ...curingSalt, product_template_id: "2", name: "Sól" },
    ]);

    await userEvent.keyboard("{Enter}");

    expect(props.onSelectProduct).toHaveBeenCalledWith(curingSalt, false);
    expect(onCreate).not.toHaveBeenCalled();
  });

  it.each([
    ["the name is listed", { name: "peklosól" }],
    ["the text is a barcode", { name: "5901234123457" }],
    ["another line's matches show under an empty name", { name: "" }],
    ["the search is still running", { isLoading: true }],
    ["the document makes no products", { creates: false }],
  ])("offers nothing when %s", async (_when, options) => {
    setup(options);
    await userEvent.click(field());
    expect(screen.getByRole("option")).toHaveTextContent("Peklosól");
  });
});

describe("LineItemRow — unit choices", () => {
  it.each([
    ["a picked product", { product_template_id: "tpl-1" }, "uom-pcs"],
    ["a line typed by hand", {}, null],
  ])("holds %s to the right units", (_case, linked, convertibleTo) => {
    const renderUomSelect = vi.fn(() => null);
    render(
      <LineItemRow
        {...makeProps()}
        renderUomSelect={renderUomSelect}
        line={makeLine(linked)}
      />,
    );

    expect(renderUomSelect).toHaveBeenCalledWith(
      "uom-pcs",
      expect.any(Function),
      convertibleTo,
    );
  });
});

describe("LineItemRow — a search that failed", () => {
  it("says so with a retry, and does not offer to make the product", async () => {
    const onQuery = vi.fn();
    render(
      <LineItemRow
        {...makeProps()}
        line={makeLine({ name: "Widget" })}
        search={{
          ...makeProps().search,
          error: "Product search failed",
          createNew: { label: (name) => `Add ${name}`, onCreate: vi.fn() },
          onQuery,
        }}
      />,
    );
    const input = screen.getByRole("combobox", { name: "Item" });
    await userEvent.click(input);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Product search failed",
    );
    expect(screen.queryByText(makeLabels().noResults)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add Widget" }),
    ).not.toBeInTheDocument();

    onQuery.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onQuery).toHaveBeenCalledWith("Widget");
    // The panel lives as long as the input has the focus.
    expect(input).toHaveFocus();
  });
});

describe("LineItemRow — a refused name", () => {
  it("keeps the suggestion panel clear of the message under the field", () => {
    // The field's box grows by the message; the input alone does not.
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        const height = this.querySelector('[role="alert"]') ? 60 : 40;
        return new DOMRect(0, 100, 300, height);
      });
    const props = makeProps();
    const line = makeLine({ sku: undefined, barcode: undefined });
    const { rerender } = render(<LineItemRow {...props} line={line} />);
    fireEvent.focus(screen.getByRole("combobox"));
    const panelTop = () =>
      Number.parseFloat(
        document.querySelector<HTMLElement>("[data-line-item-dropdown]")!.style
          .top,
      );
    expect(panelTop()).toBeLessThan(160);

    // A refused press puts the message under a panel that is already open.
    rerender(
      <LineItemRow
        {...props}
        line={line}
        error={{ name: "Pick from stock" }}
      />,
    );

    expect(panelTop()).toBeGreaterThanOrEqual(160);
    rect.mockRestore();
  });
});
