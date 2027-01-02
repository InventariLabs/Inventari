import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { signInWith, signOut } from "@/test/auth";
import { CookForStockModal } from "./CookForStockModal";
import { QueryWrapper } from "@/test/queryWrapper";

const mocks = vi.hoisted(() => ({
  places: [] as Array<{ id: string; name: string }>,
  // The places the stock scope still offers, by id; every named one unless a
  // spec says otherwise.
  offered: null as string[] | null,
  offer: {} as Record<string, unknown>,
  scope: vi.fn(),
  createMakerRecipeFromCulinary: vi.fn(),
  createProductionOrderFromBridge: vi.fn(),
  discardBridgeRecipe: vi.fn(),
  findBridgedRecipe: vi.fn(),
  navigate: vi.fn(),
  productSelect: vi.fn(),
  searchProps: null as Record<string, unknown> | null,
  // The production recipe the review reads back.
  reviewed: undefined as Record<string, unknown> | undefined,
  // What the product search hands back: a product with no unit by default.
  product: {
    product_template_id: "tpl-jam",
    name: "Jam Jar",
    uom_id: null as string | null,
    uom_symbol: null as string | null,
  },
}));

// The unit catalogue: a kilogram is measured, a piece is counted.
vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/shared/hooks/useUoms")>()),
  useUoms: () => ({
    data: [
      { id: "cat-w", name: "Weight", uoms: [{ id: "uom-kg", symbol: "kg" }] },
      { id: "cat-u", name: "Unit", uoms: [{ id: "uom-pc", symbol: "pcs" }] },
    ],
  }),
}));

// What the output picker offers is the server's answer (useLocationOffer, and
// whether the stock scope still offers the remembered place); the field
// itself is LocationCombobox,
// whose own spec drives the search. Here it is the plain combobox over the
// places a spec names, so the modal's flows run in one render.
vi.mock("@/hooks/queries/useLocations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/queries/useLocations")>()),
  useLocationOffer: () => mocks.offer,
  useOfferedLocations: (ids: ReadonlyArray<string | null | undefined>) => ({
    data: ids.filter(
      (id): id is string =>
        !!id && (mocks.offered ?? mocks.places.map((p) => p.id)).includes(id),
    ),
    isLoading: false,
  }),
}));
vi.mock("@/components/LocationCombobox", async () => {
  const { SearchableCombobox } =
    await import("@/components/ui/SearchableCombobox");
  return {
    LocationCombobox: ({
      scope,
      ...props
    }: { scope?: unknown } & Record<string, unknown>) => {
      mocks.scope(scope);
      return (
        <SearchableCombobox
          {...(props as unknown as import("react").ComponentProps<
            typeof SearchableCombobox
          >)}
          options={mocks.places as never}
        />
      );
    },
  };
});

vi.mock("@/modules/maker/api/recipeBridge", () => ({
  createMakerRecipeFromCulinary: mocks.createMakerRecipeFromCulinary,
  createProductionOrderFromBridge: mocks.createProductionOrderFromBridge,
  discardBridgeRecipe: mocks.discardBridgeRecipe,
  findBridgedRecipe: mocks.findBridgedRecipe,
}));

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useMakerRecipe: () => ({
    data: mocks.reviewed,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useRemoveMissingIngredient: () => ({
    mutate: (_: unknown, options: { onSuccess: () => void }) =>
      options.onSuccess(),
  }),
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return { ...actual, useNavigate: () => mocks.navigate };
});

// Lightweight stand-in: renders its own label (like the real component) and
// a selectable product button that calls onSelect.
vi.mock("@/modules/maker/components/ProductSearchInput", () => ({
  ProductSearchInput: (props: {
    onSelect: (p: unknown) => void;
    label?: string;
    defaultUomSymbol?: string | null;
    createProduct?: ((name: string, uomId: string) => Promise<unknown>) | null;
  }) => {
    mocks.searchProps = props;
    const { onSelect, label, createProduct } = props;
    return (
      <div>
        {label && <span>{label}</span>}
        <button
          type="button"
          data-testid="mock-product-option"
          onClick={() => onSelect(mocks.product)}
        >
          Jam Jar
        </button>
        <button
          type="button"
          data-testid="mock-product-create"
          onClick={async () => {
            if (createProduct) {
              onSelect(await createProduct("New Jam", "uom-pc"));
            }
          }}
        >
          Create New Jam
        </button>
      </div>
    );
  },
}));

// Expose the shortage state via a confirm button wired to onConfirm.
vi.mock("@/modules/maker/components/ShortageModal", () => ({
  ShortageModal: ({
    open,
    shortages,
    canConfirm,
    onConfirm,
    onCancel,
  }: {
    open: boolean;
    shortages: Array<{ child_template_name: string | null; shortage: string }>;
    canConfirm: boolean;
    onConfirm: () => void;
    onCancel: () => void;
  }) =>
    open ? (
      <div data-testid="shortage-modal">
        <span>{shortages[0]?.child_template_name}</span>
        {canConfirm && (
          <button
            type="button"
            data-testid="shortage-confirm"
            onClick={onConfirm}
          >
            confirm
          </button>
        )}
        <button type="button" onClick={onCancel}>
          cancel
        </button>
      </div>
    ) : null,
}));

// The slot hands the sheet the three fields it reads, not the recipe record.
const recipe = { id: "culinary-1", name: "Fruit Jam", servings: 6 };

const shortageWarning = {
  response: {
    status: 422,
    data: {
      detail: {
        error: "shortage_warning",
        shortages: [
          {
            child_template_id: "tpl-fruit",
            child_template_name: "Fruit",
            needed: "2.000000",
            available: "0",
            shortage: "2.000000",
            uom_symbol: "kg",
            convertible: true,
          },
        ],
      },
    },
  },
};

/** The location combobox trigger — it shows the pick or the placeholder. */
function storageTrigger() {
  return screen.getByRole("combobox", { name: "To location" });
}

/** Opens the location combobox and picks the option by its visible name. */
function pickStorage(name: string) {
  fireEvent.click(storageTrigger());
  // The trigger shows the current pick, so the name can appear twice: on the
  // trigger and in the list. The list is the one that was just opened.
  const matches = screen.getAllByText(name);
  fireEvent.click(matches[matches.length - 1]);
}

/** What the stock picker offers, as `useLocationOffer` answers it. */
function serveScopedStorages(list: Array<{ id: string; name: string }>) {
  mocks.places = list;
  mocks.offered = null;
  mocks.offer = {
    total: list.length,
    first: list.slice(0, 2),
    emptyReason: list.length === 0 ? "nothing-to-offer" : null,
    isError: false,
    error: null,
    refetch: vi.fn(),
  };
}

function renderModal(onClose: () => void = vi.fn()) {
  serveScopedStorages([{ id: "loc-1", name: "Output Store" }]);
  return render(
    <QueryWrapper>
      <MemoryRouter>
        <CookForStockModal open onClose={onClose} recipe={recipe} />
      </MemoryRouter>
    </QueryWrapper>,
  );
}

describe("CookForStockModal (cooking-to-stock bridge)", () => {
  afterEach(() => signOut());

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.product = {
      product_template_id: "tpl-jam",
      name: "Jam Jar",
      uom_id: null,
      uom_symbol: null,
    };
    serveScopedStorages([{ id: "loc-1", name: "Output Store" }]);
    mocks.createMakerRecipeFromCulinary.mockResolvedValue({
      id: "maker-recipe-1",
      name: "Fruit Jam",
      output_template_id: "tpl-jam",
      source_recipe_id: "culinary-1",
      lines: [],
      created: true,
    });
    mocks.discardBridgeRecipe.mockResolvedValue(undefined);
    mocks.searchProps = null;
    signInWith(["items:write", "maker:write", "maker:manage"]);
    // No production recipe was made from this pair yet.
    mocks.findBridgedRecipe.mockResolvedValue(null);
    mocks.createProductionOrderFromBridge.mockResolvedValue({
      id: "order-1",
      status: "DRAFT",
      output_template_id: "tpl-jam",
      planned_qty: "12.000",
      output_location_id: "loc-1",
      created_at: "2026-08-09T00:00:00Z",
    });
  });

  it("renders the product label exactly once (no duplicated label)", () => {
    renderModal();
    // ProductSearchInput already renders its own label via the `label` prop;
    // a hand-written label next to it duplicated "Output product".
    expect(screen.getAllByText("Output product")).toHaveLength(1);
  });

  it("says what cooking for stock does instead of naming the production mechanism", () => {
    renderModal();

    expect(
      screen.getByText(/^Cook "Fruit Jam" for stock: choose the product/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/production recipe/i)).not.toBeInTheDocument();
  });

  it("disables submit until product, scale and storage are chosen", () => {
    renderModal();
    const submit = screen.getByTestId("cook-for-stock-submit");
    expect(submit).toBeDisabled();

    fireEvent.click(screen.getByTestId("mock-product-option"));
    fireEvent.change(screen.getByTestId("cook-for-stock-scale-input"), {
      target: { value: "2" },
    });
    pickStorage("Output Store");
    expect(submit).toBeEnabled();
  });

  it("states no quantity before a product says what it is counted in", () => {
    renderModal();
    expect(screen.getByTestId("cook-for-stock-planned-qty").textContent).toBe(
      "—",
    );
  });

  it("shows planned output = servings × scale, never as a bare number", () => {
    renderModal();
    fireEvent.click(screen.getByTestId("mock-product-option"));
    expect(screen.getByTestId("cook-for-stock-planned-qty").textContent).toBe(
      "6 pcs.",
    );
    fireEvent.change(screen.getByTestId("cook-for-stock-scale-input"), {
      target: { value: "3" },
    });
    expect(screen.getByTestId("cook-for-stock-planned-qty").textContent).toBe(
      "18 pcs.",
    );
  });

  describe("a product counted in a weight", () => {
    beforeEach(() => {
      mocks.product = {
        product_template_id: "tpl-jam",
        name: "Jam Jar",
        uom_id: "uom-kg",
        // The search result may not carry the symbol; the catalogue does.
        uom_symbol: null,
      };
    });

    it("never takes the servings as the amount of a kilogram product", () => {
      renderModal();
      fireEvent.click(screen.getByTestId("mock-product-option"));

      expect(screen.getByTestId("cook-for-stock-yield-input")).toHaveValue(
        null,
      );
      expect(screen.getByTestId("cook-for-stock-planned-qty").textContent).toBe(
        "—",
      );
      pickStorage("Output Store");
      expect(screen.getByTestId("cook-for-stock-submit")).toBeDisabled();
    });

    it("starts a bridged pair from the stored yield, with its unit", async () => {
      mocks.findBridgedRecipe.mockResolvedValue({
        batch_yield_qty: "1.5000",
        batch_yield_uom_symbol: "kg",
      });
      renderModal();
      fireEvent.click(screen.getByTestId("mock-product-option"));

      await waitFor(() =>
        expect(screen.getByTestId("cook-for-stock-yield-input")).toHaveValue(
          1.5,
        ),
      );
      expect(screen.getByText(/one batch makes 1\.5 kg/)).toBeInTheDocument();
      expect(screen.queryByText(/number of servings/)).not.toBeInTheDocument();
    });

    it("ends the stored-yield sentence once after an abbreviated unit", async () => {
      mocks.findBridgedRecipe.mockResolvedValue({
        batch_yield_qty: "10.0000",
        batch_yield_uom_symbol: "pcs.",
      });
      renderModal();
      fireEvent.click(screen.getByTestId("mock-product-option"));

      expect(
        await screen.findByText(/one batch makes 10 pcs\. Change it in/),
      ).toBeInTheDocument();
      expect(screen.queryByText(/pcs\.\./)).not.toBeInTheDocument();
    });

    it("names a stored yield that equals the servings as doubtful", async () => {
      // The recipe serves 6: a stored "6 kg" is the servings taken for a
      // weight, not an amount anybody measured.
      mocks.findBridgedRecipe.mockResolvedValue({
        batch_yield_qty: "6.0000",
        batch_yield_uom_symbol: "kg",
      });
      renderModal();
      fireEvent.click(screen.getByTestId("mock-product-option"));

      expect(
        await screen.findByText(
          /6 kg per batch\. That is the number of servings/,
        ),
      ).toBeInTheDocument();
      // Not offered as the amount to enter: the field is empty and a run
      // cannot be created until somebody types a yield.
      expect(screen.getByTestId("cook-for-stock-yield-input")).toHaveValue(
        null,
      );
      expect(screen.getByTestId("cook-for-stock-planned-qty").textContent).toBe(
        "—",
      );
      pickStorage("Output Store");
      expect(screen.getByTestId("cook-for-stock-submit")).toBeDisabled();
    });

    it("forgets the cached 'no BOM yet' answer once the bridge has made one", async () => {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: 300_000 } },
      });
      const invalidate = vi.spyOn(queryClient, "invalidateQueries");
      serveScopedStorages([{ id: "loc-1", name: "Output Store" }]);
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <CookForStockModal open onClose={vi.fn()} recipe={recipe} />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      fireEvent.click(screen.getByTestId("mock-product-option"));
      fireEvent.change(screen.getByTestId("cook-for-stock-yield-input"), {
        target: { value: "1.1" },
      });
      pickStorage("Output Store");
      fireEvent.click(screen.getByTestId("cook-for-stock-submit"));

      await waitFor(() =>
        expect(invalidate).toHaveBeenCalledWith({
          queryKey: queryKeys.maker.recipesAll,
        }),
      );
    });

    it("plans the run from what one batch makes, in the product's unit", async () => {
      renderModal();
      fireEvent.click(screen.getByTestId("mock-product-option"));
      fireEvent.change(screen.getByTestId("cook-for-stock-yield-input"), {
        target: { value: "1.1" },
      });
      fireEvent.change(screen.getByTestId("cook-for-stock-scale-input"), {
        target: { value: "2" },
      });
      expect(screen.getByTestId("cook-for-stock-planned-qty").textContent).toBe(
        "2.2 kg",
      );
      pickStorage("Output Store");
      fireEvent.click(screen.getByTestId("cook-for-stock-submit"));

      await waitFor(() => {
        expect(mocks.createMakerRecipeFromCulinary).toHaveBeenCalledWith(
          expect.objectContaining({ batch_yield_qty: "1.1" }),
        );
        expect(mocks.createProductionOrderFromBridge).toHaveBeenCalledWith(
          expect.objectContaining({ planned_qty: "2.2" }),
        );
      });
    });

    it("sends a yield with the four places the backend keeps", async () => {
      renderModal();
      fireEvent.click(screen.getByTestId("mock-product-option"));
      fireEvent.change(screen.getByTestId("cook-for-stock-yield-input"), {
        target: { value: "1.12345" },
      });
      pickStorage("Output Store");
      fireEvent.click(screen.getByTestId("cook-for-stock-submit"));

      await waitFor(() => {
        expect(mocks.createMakerRecipeFromCulinary).toHaveBeenCalledWith(
          expect.objectContaining({ batch_yield_qty: "1.1235" }),
        );
      });
    });
  });

  it("starts a new output product in pieces for a portions recipe", () => {
    renderModal();

    expect(mocks.searchProps?.defaultUomSymbol).toBe("pcs");
  });

  describe("a product typed as new", () => {
    const newJam = { name: "New Jam", uom_id: "uom-pc" };
    const saved = {
      id: "maker-recipe-1",
      output_template_id: "tpl-new",
      lines: [],
      created: true,
      order_id: "order-9",
    };

    async function submitNewProduct(onClose: () => void = vi.fn()) {
      renderModal(onClose);
      fireEvent.click(screen.getByTestId("mock-product-create"));
      await screen.findByText("New Jam");
      pickStorage("Output Store");
      // The answers arrive inside act, before the caller starts to wait.
      await act(async () => {
        fireEvent.click(screen.getByTestId("cook-for-stock-submit"));
      });
    }

    it("saves nothing when the sheet is abandoned", async () => {
      const onClose = vi.fn();
      renderModal(onClose);
      fireEvent.click(screen.getByTestId("mock-product-create"));
      await screen.findByText("New Jam");
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(mocks.createMakerRecipeFromCulinary).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });

    it("goes to the server with its recipe and run in one request", async () => {
      mocks.createMakerRecipeFromCulinary.mockResolvedValue(saved);
      await submitNewProduct();

      await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith(
          "/maker/production/order-9",
        ),
      );
      expect(mocks.createMakerRecipeFromCulinary).toHaveBeenCalledWith({
        source_recipe_id: "culinary-1",
        new_output: newJam,
        run: {
          planned_qty: "6",
          output_location_id: "loc-1",
          confirm_shortage: false,
        },
        name: "Fruit Jam",
        batch_yield_qty: "6",
      });
      expect(mocks.createProductionOrderFromBridge).not.toHaveBeenCalled();
    });

    it("stays unsaved through a shortage, and is sent again once confirmed", async () => {
      mocks.createMakerRecipeFromCulinary
        .mockRejectedValueOnce(shortageWarning)
        .mockResolvedValueOnce(saved);
      await submitNewProduct();

      fireEvent.click(await screen.findByTestId("shortage-confirm"));

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalled());
      expect(mocks.createMakerRecipeFromCulinary).toHaveBeenLastCalledWith(
        expect.objectContaining({
          new_output: newJam,
          run: expect.objectContaining({ confirm_shortage: true }),
        }),
      );
      expect(mocks.discardBridgeRecipe).not.toHaveBeenCalled();
    });

    it("leaves with its recipe when the missing ingredients are not answered", async () => {
      mocks.reviewed = {
        id: "maker-recipe-1",
        output_template_id: "tpl-new",
        missing_ingredients: [
          {
            id: "missing-1",
            name: "walnuts",
            quantity: "100.000",
            uom_id: "uom-g",
            unit: "g",
          },
        ],
      };
      mocks.createMakerRecipeFromCulinary.mockResolvedValue({
        ...mocks.reviewed,
        lines: [],
        created: true,
        order_id: null,
      });
      await submitNewProduct();
      await screen.findByTestId("cook-for-stock-review");

      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(mocks.discardBridgeRecipe).toHaveBeenCalledWith(
        "maker-recipe-1",
        true,
      );
      // The next sheet does not open on the product just removed.
      expect(screen.queryByText("New Jam")).not.toBeInTheDocument();
    });

    it("is not offered to an account that may not create products", () => {
      signInWith(["maker:write", "maker:manage"]);
      renderModal();

      expect(mocks.searchProps?.createProduct).toBeNull();
    });
  });

  it("offers the servings as the amount for a product counted in pieces", () => {
    mocks.product = {
      product_template_id: "tpl-jam",
      name: "Jam Jar",
      uom_id: "uom-pc",
      uom_symbol: "pcs",
    };
    renderModal();
    fireEvent.click(screen.getByTestId("mock-product-option"));

    expect(screen.getByTestId("cook-for-stock-yield-input")).toHaveValue(6);
    expect(screen.getByTestId("cook-for-stock-planned-qty").textContent).toBe(
      "6 pcs.",
    );
  });

  it("snapshots the culinary recipe and creates a DRAFT order (happy path)", async () => {
    renderModal();
    fireEvent.click(screen.getByTestId("mock-product-option"));
    fireEvent.change(screen.getByTestId("cook-for-stock-scale-input"), {
      target: { value: "2" },
    });
    pickStorage("Output Store");
    fireEvent.click(screen.getByTestId("cook-for-stock-submit"));

    await waitFor(() => {
      expect(mocks.createMakerRecipeFromCulinary).toHaveBeenCalledWith({
        source_recipe_id: "culinary-1",
        output_template_id: "tpl-jam",
        name: "Fruit Jam",
        batch_yield_qty: "6",
      });
      // planned_qty = servings(6) × scale(2)
      expect(mocks.createProductionOrderFromBridge).toHaveBeenCalledWith({
        output_template_id: "tpl-jam",
        recipe_id: "maker-recipe-1",
        planned_qty: "12",
        output_location_id: "loc-1",
        confirm_shortage: false,
      });
      expect(mocks.navigate).toHaveBeenCalledWith("/maker/production/order-1");
    });
  });

  it("reuses an existing snapshot recipe idempotently (backend returns same id)", async () => {
    renderModal();
    fireEvent.click(screen.getByTestId("mock-product-option"));
    pickStorage("Output Store");
    fireEvent.click(screen.getByTestId("cook-for-stock-submit"));

    await waitFor(() => {
      expect(mocks.createMakerRecipeFromCulinary).toHaveBeenCalledTimes(1);
      expect(mocks.createProductionOrderFromBridge).toHaveBeenCalledWith(
        expect.objectContaining({
          recipe_id: "maker-recipe-1",
          planned_qty: "6",
        }),
      );
    });
  });

  it("shows a shortage warning and re-posts with confirm_shortage", async () => {
    mocks.createProductionOrderFromBridge
      .mockRejectedValueOnce(shortageWarning)
      .mockResolvedValueOnce({
        id: "order-2",
        status: "DRAFT",
        output_template_id: "tpl-jam",
        planned_qty: "6.000",
        output_location_id: "loc-1",
        created_at: "2026-08-09T00:00:00Z",
      });

    renderModal();
    fireEvent.click(screen.getByTestId("mock-product-option"));
    pickStorage("Output Store");
    fireEvent.click(screen.getByTestId("cook-for-stock-submit"));

    await waitFor(() => {
      expect(screen.getByTestId("shortage-modal")).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId("shortage-confirm"));

    await waitFor(() => {
      expect(mocks.createProductionOrderFromBridge).toHaveBeenCalledWith(
        expect.objectContaining({ confirm_shortage: true }),
      );
      expect(mocks.navigate).toHaveBeenCalledWith("/maker/production/order-2");
    });
  });

  describe("ingredients the production recipe could not carry", () => {
    const walnuts = {
      id: "missing-1",
      name: "walnuts",
      quantity: "100.000",
      uom_id: "uom-g",
      unit: "g",
    };

    beforeEach(() => {
      mocks.reviewed = {
        id: "maker-recipe-1",
        output_template_id: "tpl-jam",
        missing_ingredients: [walnuts],
      };
      mocks.createMakerRecipeFromCulinary.mockResolvedValue({
        ...mocks.reviewed,
        lines: [],
        created: true,
      });
    });

    async function submitAndReview(onClose: () => void = vi.fn()) {
      renderModal(onClose);
      fireEvent.click(screen.getByTestId("mock-product-option"));
      pickStorage("Output Store");
      fireEvent.click(screen.getByTestId("cook-for-stock-submit"));
      await screen.findByTestId("cook-for-stock-review");
    }

    it("names them before a batch is planned, and plans it when told to", async () => {
      await submitAndReview();

      expect(screen.getByText("walnuts")).toBeInTheDocument();
      expect(screen.getByTestId("maker-missing-link")).toBeInTheDocument();
      expect(mocks.createProductionOrderFromBridge).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId("cook-for-stock-continue"));

      await waitFor(() => {
        expect(mocks.navigate).toHaveBeenCalledWith(
          "/maker/production/order-1",
        );
      });
    });

    it("discards the new recipe when the sheet is left unanswered", async () => {
      await submitAndReview();

      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(mocks.discardBridgeRecipe).toHaveBeenCalledWith(
        "maker-recipe-1",
        false,
      );
    });

    it("keeps the recipe once an ingredient on it was answered", async () => {
      await submitAndReview();

      fireEvent.click(screen.getByTestId("maker-missing-remove"));
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(mocks.discardBridgeRecipe).not.toHaveBeenCalled();
    });
  });

  describe("backing out of the bridge", () => {
    /**
     * The bridge builds two records in two calls: the snapshot, then the
     * order. When the second is refused and the operator walks away, the
     * first is taken along with it: no formula is left in the production
     * catalogue that nobody created on purpose and no screen mentioned.
     */
    async function refuseTheOrderAndLeave() {
      const onClose = vi.fn();
      mocks.createProductionOrderFromBridge.mockRejectedValue(shortageWarning);

      renderModal(onClose);
      fireEvent.click(screen.getByTestId("mock-product-option"));
      pickStorage("Output Store");
      fireEvent.click(screen.getByTestId("cook-for-stock-submit"));

      await waitFor(() => {
        expect(screen.getByTestId("shortage-modal")).toBeTruthy();
      });
      fireEvent.click(screen.getByText("cancel"));
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      return onClose;
    }

    it("discards the snapshot it created when the order never happened", async () => {
      const onClose = await refuseTheOrderAndLeave();

      await waitFor(() => {
        expect(mocks.discardBridgeRecipe).toHaveBeenCalledWith(
          "maker-recipe-1",
          false,
        );
      });
      expect(onClose).toHaveBeenCalled();
    });

    it("forgets the production recipe lookup once the snapshot is gone", async () => {
      // The sheet's own lookup found the snapshot it created; once that is
      // discarded the cached answer would tell the next sheet on the pair
      // that a production recipe still exists.
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const invalidate = vi.spyOn(client, "invalidateQueries");
      mocks.createProductionOrderFromBridge.mockRejectedValue(shortageWarning);
      serveScopedStorages([{ id: "loc-1", name: "Output Store" }]);
      render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <CookForStockModal open onClose={vi.fn()} recipe={recipe} />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      fireEvent.click(screen.getByTestId("mock-product-option"));
      pickStorage("Output Store");
      fireEvent.click(screen.getByTestId("cook-for-stock-submit"));
      await waitFor(() => {
        expect(screen.getByTestId("shortage-modal")).toBeTruthy();
      });
      // Once for the snapshot made, not yet for the one thrown away.
      expect(invalidate).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByText("cancel"));
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      await waitFor(() => {
        expect(invalidate).toHaveBeenCalledTimes(2);
      });
      expect(invalidate).toHaveBeenLastCalledWith({
        queryKey: queryKeys.maker.recipesAll,
      });
    });

    it("opens the next sheet on the pair without the discarded recipe, even before the lookup answers", async () => {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const snapshot = {
        id: "maker-recipe-1",
        batch_yield_qty: "10",
        batch_yield_uom_symbol: null,
      };
      // The sheet's own lookup found the snapshot it created.
      mocks.findBridgedRecipe.mockResolvedValue(snapshot);
      mocks.createProductionOrderFromBridge.mockRejectedValue(shortageWarning);
      serveScopedStorages([{ id: "loc-1", name: "Output Store" }]);
      const sheet = (open: boolean) => (
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <CookForStockModal
              open={open}
              onClose={() => view.rerender(sheet(false))}
              recipe={recipe}
            />
          </MemoryRouter>
        </QueryClientProvider>
      );
      const view = render(sheet(true));
      fireEvent.click(screen.getByTestId("mock-product-option"));
      pickStorage("Output Store");
      fireEvent.click(screen.getByTestId("cook-for-stock-submit"));
      await waitFor(() => {
        expect(screen.getByTestId("shortage-modal")).toBeTruthy();
      });
      fireEvent.click(screen.getByText("cancel"));
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      await waitFor(() => {
        expect(mocks.discardBridgeRecipe).toHaveBeenCalled();
      });
      // What the next sheet on the pair reads before its own lookup answers.
      await waitFor(() => {
        expect(
          client.getQueryData(
            queryKeys.maker.bridgedRecipe("tpl-jam", recipe.id),
          ),
        ).toBeNull();
      });
    });

    it("keeps a snapshot that was already there", async () => {
      // The endpoint is idempotent: a second attempt on the same pair hands
      // back the first snapshot, which this attempt did not create and has
      // no business deleting.
      mocks.createMakerRecipeFromCulinary.mockResolvedValue({
        id: "maker-recipe-1",
        name: "Fruit Jam",
        output_template_id: "tpl-jam",
        source_recipe_id: "culinary-1",
        lines: [],
        created: false,
      });

      await refuseTheOrderAndLeave();

      expect(mocks.discardBridgeRecipe).not.toHaveBeenCalled();
    });
  });

  describe("target location", () => {
    beforeEach(() => {
      localStorage.clear();
    });

    /**
     * The field is required and stays required — the order's target location
     * column is not nullable, and a finished batch needs somewhere to land.
     * Requiring an answer is not the same as asking for one, and with a single
     * location in the organization there is only one answer to give.
     */
    it("starts on the only location there is", () => {
      renderModal();

      expect(storageTrigger()).toHaveTextContent("Output Store");
    });

    it("asks for a stock flow's places, so a batch never lands on a module's shelf", () => {
      mocks.scope.mockClear();
      serveScopedStorages([
        { id: "loc-1", name: "Output Store" },
        { id: "loc-2", name: "Cold Room" },
      ]);

      render(
        <QueryWrapper>
          <MemoryRouter>
            <CookForStockModal open onClose={vi.fn()} recipe={recipe} />
          </MemoryRouter>
        </QueryWrapper>,
      );

      expect(mocks.scope).toHaveBeenCalledWith({
        purpose: "stock",
        excludeHeldBack: true,
      });
    });

    it("asks when there is a real choice to make", () => {
      serveScopedStorages([
        { id: "loc-1", name: "Output Store" },
        { id: "loc-2", name: "Cold Room" },
      ]);

      render(
        <QueryWrapper>
          <MemoryRouter>
            <CookForStockModal open onClose={vi.fn()} recipe={recipe} />
          </MemoryRouter>
        </QueryWrapper>,
      );

      expect(storageTrigger()).toHaveTextContent(
        "Choose where the output goes",
      );
    });

    it("offers the location the last batch went to", () => {
      // The modal reads through the validated JSON pair, so the value a
      // previous instance left behind is the JSON shape.
      localStorage.setItem(
        "inventari:cookForStock:outputLocation",
        JSON.stringify("loc-2"),
      );
      serveScopedStorages([
        { id: "loc-1", name: "Output Store" },
        { id: "loc-2", name: "Cold Room" },
      ]);

      render(
        <QueryWrapper>
          <MemoryRouter>
            <CookForStockModal open onClose={vi.fn()} recipe={recipe} />
          </MemoryRouter>
        </QueryWrapper>,
      );

      expect(storageTrigger()).toHaveTextContent("Cold Room");
    });

    it("offers to create the first location instead of an empty list", () => {
      // "No location matches" answers a search. An organization with none
      // has not searched for anything, and the way to fix that is here, not three
      // screens away with this sheet abandoned on the way.
      serveScopedStorages([]);

      render(
        <QueryWrapper>
          <MemoryRouter>
            <CookForStockModal open onClose={vi.fn()} recipe={recipe} />
          </MemoryRouter>
        </QueryWrapper>,
      );

      expect(
        screen.queryByRole("combobox", { name: "To location" }),
      ).toBeNull();
      expect(
        screen.getByRole("button", { name: "Create location" }),
      ).toBeInTheDocument();
    });

    it("ignores a remembered location the stock flow no longer offers", () => {
      // The shelf still exists and is still internal, but it has since been
      // given to a module (equipment): naming it is not offering it.
      localStorage.setItem(
        "inventari:cookForStock:outputLocation",
        JSON.stringify("loc-eq"),
      );
      serveScopedStorages([
        { id: "loc-1", name: "Output Store" },
        { id: "loc-2", name: "Cold Room" },
        { id: "loc-eq", name: "Tool Shelf" },
      ]);
      mocks.offered = ["loc-1", "loc-2"];

      render(
        <QueryWrapper>
          <MemoryRouter>
            <CookForStockModal open onClose={vi.fn()} recipe={recipe} />
          </MemoryRouter>
        </QueryWrapper>,
      );

      expect(storageTrigger()).toHaveTextContent(
        "Choose where the output goes",
      );
    });

    it("ignores a remembered location that no longer exists", () => {
      localStorage.setItem(
        "inventari:cookForStock:outputLocation",
        JSON.stringify("gone"),
      );
      serveScopedStorages([
        { id: "loc-1", name: "Output Store" },
        { id: "loc-2", name: "Cold Room" },
      ]);

      render(
        <QueryWrapper>
          <MemoryRouter>
            <CookForStockModal open onClose={vi.fn()} recipe={recipe} />
          </MemoryRouter>
        </QueryWrapper>,
      );

      expect(storageTrigger()).toHaveTextContent(
        "Choose where the output goes",
      );
    });
  });

  /** A read-only result styled as a field read as a second thing to fill in. */
  it("shows where the planned output came from", () => {
    renderModal();
    fireEvent.click(screen.getByTestId("mock-product-option"));
    fireEvent.change(screen.getByTestId("cook-for-stock-scale-input"), {
      target: { value: "3" },
    });

    expect(screen.getByTestId("cook-for-stock-planned-qty").tagName).toBe("P");
    expect(screen.getByText(/6 pcs. per batch × 3/)).toBeInTheDocument();
  });
});
