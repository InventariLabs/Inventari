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
  planBatchFromCulinary: vi.fn(),
  findBridgedRecipe: vi.fn(),
  navigate: vi.fn(),
  productSelect: vi.fn(),
  searchProps: null as Record<string, unknown> | null,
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
  useFlatUoms: () => ({
    data: [
      { id: "uom-kg", symbol: "kg" },
      { id: "uom-pc", symbol: "pcs" },
    ],
    isError: false,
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
  planBatchFromCulinary: mocks.planBatchFromCulinary,
  findBridgedRecipe: mocks.findBridgedRecipe,
}));

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useAddBomLineToRecipe: () => ({ mutate: vi.fn(), isPending: false }),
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
    mocks.planBatchFromCulinary.mockResolvedValue({ orderId: "order-1" });
    mocks.searchProps = null;
    signInWith(["items:write", "maker:write", "maker:manage"]);
    // No production recipe was made from this pair yet.
    mocks.findBridgedRecipe.mockResolvedValue(null);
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
        expect(mocks.planBatchFromCulinary).toHaveBeenCalledWith(
          expect.objectContaining({
            batch_yield_qty: "1.1",
            run: expect.objectContaining({ planned_qty: "2.2" }),
          }),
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
        expect(mocks.planBatchFromCulinary).toHaveBeenCalledWith(
          expect.objectContaining({ batch_yield_qty: "1.1235" }),
        );
      });
    });

    it("plans the three places a run's quantity has, from a finer yield", async () => {
      renderModal();
      fireEvent.click(screen.getByTestId("mock-product-option"));
      fireEvent.change(screen.getByTestId("cook-for-stock-yield-input"), {
        target: { value: "1.2345" },
      });
      expect(screen.getByTestId("cook-for-stock-planned-qty").textContent).toBe(
        "1.235 kg",
      );
      pickStorage("Output Store");
      fireEvent.click(screen.getByTestId("cook-for-stock-submit"));

      await waitFor(() => {
        expect(mocks.planBatchFromCulinary).toHaveBeenCalledWith(
          expect.objectContaining({
            batch_yield_qty: "1.2345",
            run: expect.objectContaining({ planned_qty: "1.235" }),
          }),
        );
      });
    });

    it("plans nothing from a yield too small for a run's quantity", () => {
      renderModal();
      fireEvent.click(screen.getByTestId("mock-product-option"));
      fireEvent.change(screen.getByTestId("cook-for-stock-yield-input"), {
        target: { value: "0.0004" },
      });
      pickStorage("Output Store");

      expect(screen.getByTestId("cook-for-stock-planned-qty").textContent).toBe(
        "—",
      );
      expect(screen.getByTestId("cook-for-stock-submit")).toBeDisabled();
    });
  });

  it("starts a new output product in pieces for a portions recipe", () => {
    renderModal();

    expect(mocks.searchProps?.defaultUomSymbol).toBe("pcs");
  });

  describe("a product typed as new", () => {
    const newJam = { name: "New Jam", uom_id: "uom-pc" };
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

      expect(mocks.planBatchFromCulinary).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });

    it("goes to the server with its recipe and run in one request", async () => {
      await submitNewProduct();

      await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith(
          "/maker/production/order-1",
        ),
      );
      expect(mocks.planBatchFromCulinary).toHaveBeenCalledWith({
        source_recipe_id: "culinary-1",
        new_output: newJam,
        run: {
          planned_qty: "6",
          output_location_id: "loc-1",
          confirm_shortage: false,
        },
        name: "Fruit Jam",
        batch_yield_qty: "6",
        missing_answers: [],
        confirm_missing: false,
      });
    });

    it("stays unsaved through a shortage, and is sent again once confirmed", async () => {
      mocks.planBatchFromCulinary
        .mockRejectedValueOnce(shortageWarning)
        .mockResolvedValueOnce({ orderId: "order-1" });
      await submitNewProduct();

      fireEvent.click(await screen.findByTestId("shortage-confirm"));

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalled());
      expect(mocks.planBatchFromCulinary).toHaveBeenLastCalledWith(
        expect.objectContaining({
          new_output: newJam,
          run: expect.objectContaining({ confirm_shortage: true }),
        }),
      );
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
      expect(mocks.planBatchFromCulinary).toHaveBeenCalledWith({
        source_recipe_id: "culinary-1",
        output_template_id: "tpl-jam",
        name: "Fruit Jam",
        batch_yield_qty: "6",
        missing_answers: [],
        confirm_missing: false,
        // planned_qty = servings(6) × scale(2)
        run: {
          planned_qty: "12",
          output_location_id: "loc-1",
          confirm_shortage: false,
        },
      });
      expect(mocks.navigate).toHaveBeenCalledWith("/maker/production/order-1");
    });
  });

  it("shows a shortage warning and re-posts with confirm_shortage", async () => {
    mocks.planBatchFromCulinary
      .mockRejectedValueOnce(shortageWarning)
      .mockResolvedValueOnce({ orderId: "order-2" });

    renderModal();
    fireEvent.click(screen.getByTestId("mock-product-option"));
    pickStorage("Output Store");
    fireEvent.click(screen.getByTestId("cook-for-stock-submit"));

    await waitFor(() => {
      expect(screen.getByTestId("shortage-modal")).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId("shortage-confirm"));

    await waitFor(() => {
      expect(mocks.planBatchFromCulinary).toHaveBeenLastCalledWith(
        expect.objectContaining({
          run: expect.objectContaining({ confirm_shortage: true }),
        }),
      );
      expect(mocks.navigate).toHaveBeenCalledWith("/maker/production/order-2");
    });
  });

  describe("ingredients the production recipe could not carry", () => {
    const walnuts = {
      id: "missing-1",
      name: "walnuts",
      quantity: "100.000",
      uom_id: "uom-kg",
      unit: "kg",
    };
    const nettles = { ...walnuts, id: "missing-2", name: "nettles" };
    const without = { missing_id: "missing-1", line: null };
    const stale = {
      isAxiosError: true,
      response: {
        status: 404,
        data: {
          detail: {
            code: "MAKER_MISSING_INGREDIENT_NOT_FOUND",
            message: "Not found",
          },
        },
      },
    };

    /** The server names them until the batch is confirmed without them. */
    beforeEach(() => {
      mocks.planBatchFromCulinary.mockImplementation(
        async (data: {
          missing_answers: Array<{ missing_id: string }>;
          confirm_missing: boolean;
        }) => {
          if (data.confirm_missing) return { orderId: "order-1" };
          const answered = data.missing_answers.map((a) => a.missing_id);
          return {
            orderId: null,
            missing: [walnuts, nettles].filter((m) => !answered.includes(m.id)),
          };
        },
      );
    });

    async function submitAndReview(pick = "mock-product-option") {
      renderModal();
      fireEvent.click(screen.getByTestId(pick));
      await screen.findByTestId("cook-for-stock-submit");
      await screen.findByRole("button", { name: "Change" });
      pickStorage("Output Store");
      fireEvent.click(screen.getByTestId("cook-for-stock-submit"));
      await screen.findByTestId("cook-for-stock-review");
    }

    async function removeFirst() {
      fireEvent.click(screen.getAllByTestId("maker-missing-remove")[0]);
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Remove" }));
      });
    }

    it("names them before a batch is planned, and plans it when told to", async () => {
      await submitAndReview();

      expect(screen.getByText("walnuts")).toBeInTheDocument();
      expect(mocks.navigate).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId("cook-for-stock-continue"));

      await waitFor(() => {
        expect(mocks.navigate).toHaveBeenCalledWith(
          "/maker/production/order-1",
        );
      });
      expect(mocks.planBatchFromCulinary).toHaveBeenLastCalledWith(
        expect.objectContaining({ confirm_missing: true, missing_answers: [] }),
      );
    });

    it("asks the server about each answer without confirming the batch, then sends them all", async () => {
      await submitAndReview();

      await removeFirst();
      await waitFor(() =>
        expect(screen.queryByText("walnuts")).not.toBeInTheDocument(),
      );
      expect(mocks.planBatchFromCulinary).toHaveBeenLastCalledWith(
        expect.objectContaining({
          confirm_missing: false,
          missing_answers: [without],
        }),
      );
      await removeFirst();
      await waitFor(() =>
        expect(screen.queryByText("nettles")).not.toBeInTheDocument(),
      );
      // Nothing is left to answer, and planning is still the reader's step.
      expect(mocks.navigate).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId("cook-for-stock-continue"));

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalled());
      expect(mocks.planBatchFromCulinary).toHaveBeenLastCalledWith(
        expect.objectContaining({
          confirm_missing: true,
          missing_answers: [without, { missing_id: "missing-2", line: null }],
        }),
      );
    });

    it("keeps the answers and the confirmation through a shortage", async () => {
      await submitAndReview();
      await removeFirst();
      await waitFor(() =>
        expect(screen.queryByText("walnuts")).not.toBeInTheDocument(),
      );
      mocks.planBatchFromCulinary.mockRejectedValueOnce(shortageWarning);
      fireEvent.click(screen.getByTestId("cook-for-stock-continue"));
      fireEvent.click(await screen.findByTestId("shortage-confirm"));

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalled());
      expect(mocks.planBatchFromCulinary).toHaveBeenLastCalledWith(
        expect.objectContaining({
          confirm_missing: true,
          missing_answers: [without],
          run: expect.objectContaining({ confirm_shortage: true }),
        }),
      );
    });

    it("sends a product typed for one with the batch instead of creating it", async () => {
      await submitAndReview();

      fireEvent.click(screen.getAllByTestId("maker-missing-link")[0]);
      await act(async () => {
        fireEvent.click(screen.getByTestId("mock-product-create"));
      });
      fireEvent.click(screen.getByTestId("maker-link-add-line"));

      await waitFor(() =>
        expect(mocks.planBatchFromCulinary).toHaveBeenLastCalledWith(
          expect.objectContaining({
            confirm_missing: false,
            missing_answers: [
              {
                missing_id: "missing-1",
                line: expect.objectContaining({
                  child_template_id: null,
                  new_product: { name: "New Jam", uom_id: "uom-pc" },
                }),
              },
            ],
          }),
        ),
      );
    });

    it("says by the form why an answer was refused, and does not keep it", async () => {
      await submitAndReview();
      mocks.planBatchFromCulinary.mockRejectedValueOnce({
        response: { status: 409, data: { detail: { message: "twice" } } },
      });

      fireEvent.click(screen.getAllByTestId("maker-missing-link")[0]);
      fireEvent.click(screen.getByTestId("mock-product-option"));
      fireEvent.click(screen.getByTestId("maker-link-add-line"));

      expect(await screen.findByTestId("maker-link-error")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("cook-for-stock-continue"));
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalled());
      expect(mocks.planBatchFromCulinary).toHaveBeenLastCalledWith(
        expect.objectContaining({ missing_answers: [] }),
      );
    });

    it("starts the review again when an ingredient was answered elsewhere", async () => {
      await submitAndReview();
      mocks.planBatchFromCulinary.mockRejectedValueOnce(stale);

      await removeFirst();

      expect(
        await screen.findByTestId("cook-for-stock-submit"),
      ).toBeInTheDocument();
    });

    it("leaves nothing to clean up when the sheet is closed", async () => {
      await submitAndReview("mock-product-create");
      const asked = mocks.planBatchFromCulinary.mock.calls.length;

      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(mocks.planBatchFromCulinary).toHaveBeenCalledTimes(asked);
      // The next sheet does not open on the product or the review left behind.
      expect(screen.queryByText("New Jam")).not.toBeInTheDocument();
      expect(screen.getByTestId("cook-for-stock-submit")).toBeInTheDocument();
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
