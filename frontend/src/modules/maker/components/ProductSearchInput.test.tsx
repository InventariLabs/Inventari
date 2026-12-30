import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render as renderBare,
  screen,
  fireEvent,
  waitFor,
  act,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ProductSearchInput } from "./ProductSearchInput";
import { ProductQuickCreateSearch } from "@/modules/shared/components/ProductQuickCreateSearch";
import type { ProductOption } from "@/modules/maker/api/products";

const productSearch =
  vi.fn<(query: string, limit?: number) => Promise<ProductOption[]>>();
const createProduct =
  vi.fn<(name: string, uom: string) => Promise<ProductOption>>();

vi.mock("@/modules/maker/api/products", () => ({
  makerProductsApi: {
    search: (q: string, limit?: number) => productSearch(q, limit),
    create: (name: string, uomId: string) => createProduct(name, uomId),
  },
}));

// What the two lookups behind the search answer; a test flips one to a failure.
const reads = vi.hoisted(() => ({
  formulasFailed: false,
  unitsFailed: false,
  refetch: vi.fn(),
}));

/** The products that have a recipe. */
const recipes = vi.hoisted(() => ({ ids: ["tpl-with-formula"] }));

vi.mock("@/modules/maker/hooks/useBom", () => ({
  useTemplateIdsWithBom: () => ({
    data: reads.formulasFailed ? undefined : recipes.ids,
    isError: reads.formulasFailed,
    refetch: reads.refetch,
  }),
}));

vi.mock("@/modules/shared/hooks/useUoms", () => ({
  useFlatUoms: () => ({
    data: reads.unitsFailed
      ? undefined
      : [
          { id: "uom-kg", name: "Kilogram", symbol: "kg" },
          { id: "uom-pcs", name: "Piece", symbol: "pcs" },
        ],
    isError: reads.unitsFailed,
    refetch: reads.refetch,
  }),
}));

const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    error: (msg: string) => toastError(msg),
    success: vi.fn(),
  },
}));

// Creating a product tells the catalogue-count cache, so the search needs a client.
function render(ui: React.ReactElement) {
  return renderBare(
    <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>,
  );
}

/** The shared search as a caller that already holds a unit for its line uses it. */
function seededSearch(defaultUomId: string, onSelect = vi.fn()) {
  return (
    <ProductQuickCreateSearch
      onSelect={onSelect}
      search={(query) => productSearch(query)}
      createProduct={createProduct}
      testId="maker-product-search"
      defaultUomId={defaultUomId}
    />
  );
}

function stub(name: string): ProductOption {
  return {
    product_template_id: "tpl-new",
    name,
    sku: "STM-0001",
    barcode: null,
    brand: null,
    uom_id: "uom-kg",
    uom_symbol: "kg",
    image_url: null,
    is_stub: false,
  };
}

function type(value: string) {
  fireEvent.change(screen.getByTestId("maker-product-search-input"), {
    target: { value },
  });
}

describe("ProductSearchInput", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reads.formulasFailed = false;
    reads.unitsFailed = false;
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  it("says the formula badges did not load, with a retry", () => {
    // A product without its badge reads as a product without a formula.
    reads.formulasFailed = true;
    render(<ProductSearchInput onSelect={vi.fn()} formulaBadge />);

    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(reads.refetch).toHaveBeenCalledTimes(1);
  });

  it("says the units did not load beside the create option, with a retry", async () => {
    // An empty unit list reads as a catalogue without units, and the new
    // product cannot be created without one.
    reads.unitsFailed = true;
    productSearch.mockResolvedValue([]);
    render(<ProductSearchInput onSelect={vi.fn()} />);

    type("kiełbasa");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    await screen.findByTestId("maker-product-search-create");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not load the units, so the new product cannot get one.",
    );
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(reads.refetch).toHaveBeenCalledTimes(1);
  });

  it("creates the typed product only in a unit the reader picked", async () => {
    productSearch.mockResolvedValue([]);
    createProduct.mockResolvedValue(stub("kiełbasa zwyczajna"));
    const onSelect = vi.fn();
    render(<ProductSearchInput onSelect={onSelect} />);

    type("kiełbasa zwyczajna");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    const createButton = await screen.findByTestId(
      "maker-product-search-create",
    );
    // The unit is asked beside the button and none is chosen for the reader:
    // a product keeps its unit once it has stock.
    expect(screen.getByTestId("maker-product-search-uom")).toHaveValue("");
    expect(createButton).toBeDisabled();

    fireEvent.change(screen.getByTestId("maker-product-search-uom"), {
      target: { value: "uom-pcs" },
    });
    fireEvent.click(createButton);

    await waitFor(() =>
      expect(createProduct).toHaveBeenCalledWith(
        "kiełbasa zwyczajna",
        "uom-pcs",
      ),
    );
    await waitFor(() =>
      expect(onSelect).toHaveBeenCalledWith(
        expect.objectContaining({ product_template_id: "tpl-new" }),
      ),
    );
  });

  it("hides the create option while matches exist", async () => {
    productSearch.mockResolvedValue([{ ...stub("kiełbasa"), is_stub: false }]);
    render(<ProductSearchInput onSelect={vi.fn()} />);

    type("kiełbasa");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    expect(
      await screen.findByTestId("maker-product-search-result"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-product-search-create"),
    ).not.toBeInTheDocument();
  });

  it("never offers the product the caller excluded", async () => {
    // The composition form passes the recipe's own output product: the
    // server refuses it as a self-reference, so the list must not carry it.
    const output = {
      ...stub("The recipe itself"),
      product_template_id: "tpl-out",
    };
    const other = { ...stub("Flour"), product_template_id: "tpl-flour" };
    productSearch.mockResolvedValue([output, other]);
    render(
      <ProductSearchInput onSelect={vi.fn()} excludeTemplateId="tpl-out" />,
    );

    type("flour");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    const results = await screen.findAllByTestId("maker-product-search-result");
    expect(results).toHaveLength(1);
    expect(results[0]).toHaveTextContent("Flour");
    expect(screen.queryByText("The recipe itself")).not.toBeInTheDocument();
  });

  it("keeps the query when creation fails so the user can retry", async () => {
    productSearch.mockResolvedValue([]);
    createProduct.mockRejectedValue(new Error("boom"));
    const onSelect = vi.fn();
    render(<ProductSearchInput onSelect={onSelect} />);

    type("nowy produkt");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    fireEvent.change(screen.getByTestId("maker-product-search-uom"), {
      target: { value: "uom-pcs" },
    });
    fireEvent.click(await screen.findByTestId("maker-product-search-create"));

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByTestId("maker-product-search-input")).toHaveValue(
      "nowy produkt",
    );
  });

  it("seeds the unit from the caller so one click creates the product", async () => {
    productSearch.mockResolvedValue([]);
    createProduct.mockResolvedValue(stub("kiełbasa zwyczajna"));
    const onSelect = vi.fn();
    render(seededSearch("uom-kg", onSelect));

    type("kiełbasa zwyczajna");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    const createButton = await screen.findByTestId(
      "maker-product-search-create",
    );
    // The line already holds its unit — the panel must not re-ask for it.
    expect(createButton).toBeEnabled();
    expect(
      screen.queryByTestId("maker-product-search-uom-required"),
    ).not.toBeInTheDocument();

    fireEvent.click(createButton);
    await waitFor(() =>
      expect(createProduct).toHaveBeenCalledWith(
        "kiełbasa zwyczajna",
        "uom-kg",
      ),
    );
  });

  it("follows the caller's unit until the reader picks one here", async () => {
    productSearch.mockResolvedValue([]);
    createProduct.mockResolvedValue(stub("powidła"));
    const client = new QueryClient();
    const withDefault = (uomId: string) => (
      <QueryClientProvider client={client}>
        {seededSearch(uomId)}
      </QueryClientProvider>
    );
    const { rerender } = renderBare(withDefault("uom-kg"));

    type("powidła");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    rerender(withDefault("uom-pcs"));
    fireEvent.click(await screen.findByTestId("maker-product-search-create"));

    await waitFor(() =>
      expect(createProduct).toHaveBeenCalledWith("powidła", "uom-pcs"),
    );
  });

  it("says why the create button waits when no default unit exists", async () => {
    productSearch.mockResolvedValue([]);
    const onSelect = vi.fn();
    render(
      <ProductQuickCreateSearch
        onSelect={onSelect}
        search={(query) => productSearch(query)}
        createProduct={createProduct}
        testId="maker-product-search"
      />,
    );

    type("kiełbasa zwyczajna");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    const createButton = await screen.findByTestId(
      "maker-product-search-create",
    );
    expect(createButton).toBeDisabled();
    // A disabled button swallows clicks silently — the missing-unit reason
    // stands next to it and is tied to the button for screen readers.
    const reason = screen.getByTestId("maker-product-search-uom-required");
    expect(reason).toBeInTheDocument();
    expect(createButton).toHaveAttribute(
      "aria-describedby",
      "maker-product-search-uom-required",
    );

    // Choosing a unit clears the sentence and wakes the button.
    fireEvent.change(screen.getByTestId("maker-product-search-uom"), {
      target: { value: "uom-pcs" },
    });
    expect(
      screen.queryByTestId("maker-product-search-uom-required"),
    ).not.toBeInTheDocument();
    expect(createButton).toBeEnabled();
  });

  it("ignores a default unit the catalogue does not know", async () => {
    productSearch.mockResolvedValue([]);
    render(seededSearch("uom-gone"));

    type("kiełbasa zwyczajna");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    expect(
      await screen.findByTestId("maker-product-search-create"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("maker-product-search-uom-required"),
    ).toBeInTheDocument();
  });

  it("lists the products that have a formula first when asked to", async () => {
    const without = {
      ...stub("Pork belly"),
      product_template_id: "tpl-plain",
    };
    const withFormula = {
      ...stub("Smoked bacon"),
      product_template_id: "tpl-with-formula",
    };
    productSearch.mockResolvedValue([without, withFormula]);
    render(<ProductSearchInput onSelect={vi.fn()} formulaBadge />);

    type("bacon");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    const results = await screen.findAllByTestId("maker-product-search-result");
    expect(results.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Smoked bacon"),
      expect.stringContaining("Pork belly"),
    ]);
  });

  it("finds a product with a formula among more matches than it shows", async () => {
    // Thirty cuts of pork match "pork"; the one with a formula is the 25th
    // the search ranks. It is what the reader is looking for, so it is not
    // left out of the ten the list shows.
    const matches = Array.from({ length: 30 }, (_, index) => ({
      ...stub(`Pork cut ${index + 1}`),
      product_template_id: index === 24 ? "tpl-with-formula" : `tpl-${index}`,
    }));
    productSearch.mockImplementation((_query, limit = 10) =>
      Promise.resolve(matches.slice(0, limit)),
    );
    render(<ProductSearchInput onSelect={vi.fn()} formulaBadge />);

    type("pork");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    const results = await screen.findAllByTestId("maker-product-search-result");
    expect(results).toHaveLength(10);
    expect(results[0].textContent).toContain("Pork cut 25");
  });

  it("marks the results that already have a formula when asked to", async () => {
    const withFormula = {
      ...stub("Soup base"),
      product_template_id: "tpl-with-formula",
    };
    const without = {
      ...stub("Plain water"),
      product_template_id: "tpl-plain",
    };
    productSearch.mockResolvedValue([withFormula, without]);
    const onSelect = vi.fn();
    render(<ProductSearchInput onSelect={onSelect} formulaBadge />);

    type("soup");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    await screen.findAllByTestId("maker-product-search-result");
    const marked = screen.getAllByTestId("maker-product-search-has-formula");
    expect(marked).toHaveLength(1);
    expect(marked[0]).toHaveAttribute("aria-label", "Has a recipe");
    expect(marked[0].closest("button")).toHaveTextContent("Soup base");
  });

  it("without the flag the rows carry no formula marker", async () => {
    const withFormula = {
      ...stub("Soup base"),
      product_template_id: "tpl-with-formula",
    };
    productSearch.mockResolvedValue([withFormula]);
    const onSelect = vi.fn();
    render(<ProductSearchInput onSelect={onSelect} />);

    type("soup");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    await screen.findAllByTestId("maker-product-search-result");
    expect(
      screen.queryByTestId("maker-product-search-has-formula"),
    ).not.toBeInTheDocument();
  });
});

describe("ProductSearchInput beside products whose names hold the typed one", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reads.formulasFailed = false;
    reads.unitsFailed = false;
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  async function search(value: string) {
    type(value);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    await screen.findAllByTestId("maker-product-search-result");
  }

  it("ends the list with the typed name as a new product, unit asked", async () => {
    productSearch.mockResolvedValue([stub("Peklosól")]);
    createProduct.mockResolvedValue(stub("Sól"));
    render(<ProductSearchInput onSelect={vi.fn()} />);

    await search(" Sól ");

    const add = screen.getByRole("button", {
      name: 'Add "Sól" as a new product',
    });
    expect(add).toBeDisabled();
    expect(screen.queryByText(/No product matches/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId("maker-product-search-uom"), {
      target: { value: "uom-kg" },
    });
    fireEvent.click(add);

    await waitFor(() =>
      expect(createProduct).toHaveBeenCalledWith("Sól", "uom-kg"),
    );
  });

  it("offers nothing when a match is exactly the typed name", async () => {
    productSearch.mockResolvedValue([
      stub("Peklosól"),
      { ...stub(" SÓL "), product_template_id: "tpl-salt" },
    ]);
    render(<ProductSearchInput onSelect={vi.fn()} />);

    await search("sól");

    expect(
      screen.queryByTestId("maker-product-search-create"),
    ).not.toBeInTheDocument();
  });

  it("takes Arrow Down past the last match to the unit, named for the new product", async () => {
    productSearch.mockResolvedValue([stub("Peklosól")]);
    render(<ProductSearchInput onSelect={vi.fn()} />);
    await search("Sól");
    const box = screen.getByTestId("maker-product-search-input");

    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box).toHaveAttribute("aria-activedescendant");
    fireEvent.keyDown(box, { key: "ArrowDown" });

    const unit = screen.getByTestId("maker-product-search-uom");
    expect(unit).toHaveFocus();
    expect(box).not.toHaveAttribute("aria-activedescendant");
    expect(
      screen.getByRole("group", { name: 'Add "Sól" as a new product' }),
    ).toContainElement(unit);
    // Escape leads back to the box and closes the list.
    fireEvent.keyDown(unit, { key: "Escape" });
    expect(box).toHaveFocus();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("takes Arrow Down to the add button when the unit is known, and Arrow Up back", async () => {
    productSearch.mockResolvedValue([stub("Peklosól")]);
    render(<ProductSearchInput onSelect={vi.fn()} defaultUomSymbol="kg" />);
    await search("Sól");
    const box = screen.getByTestId("maker-product-search-input");

    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    const add = screen.getByTestId("maker-product-search-create");
    expect(add).toHaveFocus();

    fireEvent.keyDown(add, { key: "ArrowUp" });
    expect(box).toHaveFocus();
    expect(screen.getByTestId("maker-product-search-result")).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("lists the very name before the products with a recipe", async () => {
    // Ten names with a recipe, which would otherwise fill the whole list.
    const withRecipe = Array.from({ length: 10 }, (_, index) => ({
      ...stub(`Sól ${index}`),
      product_template_id: `tpl-recipe-${index}`,
    }));
    recipes.ids = withRecipe.map((p) => p.product_template_id);
    productSearch.mockResolvedValue([
      ...withRecipe,
      { ...stub("Sól"), product_template_id: "tpl-plain" },
    ]);
    render(<ProductSearchInput onSelect={vi.fn()} formulaBadge />);

    await search("sól");

    const rows = screen.getAllByTestId("maker-product-search-result");
    expect(rows).toHaveLength(10);
    expect(within(rows[0]).getByText("Sól")).toBeInTheDocument();
  });
});
