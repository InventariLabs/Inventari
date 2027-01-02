import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  AxiosError,
  AxiosHeaders,
  type InternalAxiosRequestConfig,
} from "axios";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { keepsUntil } from "@/module-sdk";
import { todayIso } from "@/utils/formatters";
import type { EstimateRead } from "@/modules/maker/types/maker";
import ProductionStartPage from "./ProductionStartPage";
import { QueryWrapper } from "@/test/queryWrapper";
import { useFormGuardStore } from "@/store/formGuardStore";
import { productionOrder, productionOrderLine } from "@/test/factories/maker";

const pricingProps = vi.hoisted(() => ({
  current: undefined as Record<string, unknown> | undefined,
}));
const estimates = vi.hoisted(() => ({
  batch: undefined as unknown,
  live: undefined as unknown,
  /** How one batch of the recipe is refused, when it is. */
  batchError: null as unknown,
  batchRetry: vi.fn(),
}));
afterEach(() => {
  estimates.batch = undefined;
  estimates.live = undefined;
});
vi.mock("@/modules/maker/hooks/useEstimate", () => ({
  useRunEstimate: (request: { method?: string } | null) => {
    const error = request && !request.method ? estimates.batchError : null;
    return {
      data: request
        ? request.method
          ? estimates.live
          : (estimates.batch ?? (error ? undefined : RECIPE_BATCH))
        : undefined,
      isPlaceholderData: false,
      isFetching: false,
      isError: error !== null,
      error,
      refetch: estimates.batchRetry,
    };
  },
  useRecipeYields: () => ({ data: undefined }),
}));

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  startMutate: vi.fn(),
  madeMutate: vi.fn(),
  addMutate: vi.fn(),
  preview: {
    data: undefined as unknown,
    isFetching: false,
    error: null as unknown,
    refetch: vi.fn(),
  },
  previewRequests: [] as unknown[],
  offer: {} as Record<string, unknown>,
  places: [] as { id: string; name: string; path?: string }[],
  scope: vi.fn(),
  navigate: vi.fn(),
  again: undefined as unknown,
  recipe: { data: undefined } as Record<string, unknown>,
  settings: { reference_direction: "MARGIN" },
}));

// What the stock picker offers is the server's answer (useLocationOffer); the
// field itself is LocationCombobox, whose own spec drives the search. Here it
// is the plain combobox over the places a spec names, so the page's flows
// can be driven in one render.
vi.mock("@/hooks/queries/useLocations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/queries/useLocations")>()),
  useLocationOffer: () => mocks.offer,
}));
vi.mock("@/components/LocationCombobox", async () => {
  const { SearchableCombobox } =
    await import("@/components/ui/SearchableCombobox");
  return {
    LocationCombobox: ({
      scope,
      ...props
    }: { scope?: unknown } & Omit<
      import("react").ComponentProps<typeof SearchableCombobox>,
      "options"
    >) => {
      mocks.scope(scope);
      return <SearchableCombobox {...props} options={mocks.places} />;
    },
  };
});

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useCreateProductionOrder: () => ({ mutate: mocks.mutate }),
  useRecordMadeProduction: () => ({ mutate: mocks.madeMutate }),
  useStartNewProduction: () => ({ mutate: mocks.startMutate }),
  useStartProduction: () => ({ mutateAsync: vi.fn() }),
  useUpdateProductionOrder: () => ({ mutateAsync: vi.fn() }),
  useProductionOrders: () => ({ data: undefined }),
  useProductionOrder: (id: string | undefined) => ({
    data: id ? mocks.again : undefined,
    error: null,
    refetch: vi.fn(),
  }),
  useAddShortagesToShoppingList: () => ({
    mutate: mocks.addMutate,
    isPending: false,
  }),
  useProductionPreview: (payload: unknown) => {
    mocks.previewRequests.push(payload);
    return mocks.preview;
  },
}));

vi.mock("@/modules/maker/hooks/useRecipes", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/modules/maker/hooks/useRecipes")
  >()),
  useMakerSettings: () => ({ data: mocks.settings }),
  useMakerRecipe: () => mocks.recipe,
}));

const header = vi.hoisted(() => ({ setHeader: () => {} }));
vi.mock("@/hooks/useModulePageHeader", () => ({
  useModulePageHeader: () => header,
}));

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({ isModuleEnabled: () => true }),
}));
const activeProfile = vi.hoisted(() => ({
  seed_profile: "clean_core" as string | null,
}));
vi.mock("@/hooks/useActiveProfile", () => ({
  useActiveProfile: () => activeProfile,
}));
const writeAccess = vi.hoisted(() => ({ items: true }));
vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: (module: string) =>
    module === "items" ? writeAccess.items : true,
  useCanManage: () => true,
}));
afterEach(() => {
  writeAccess.items = true;
});
vi.mock("@/hooks/useMoney", async () => {
  const { unitResult } = await import("@/utils/unitCost");
  // The cost of a unit is money at the currency's places once it reaches a
  // grosz; below one it keeps the places that say what it costs.
  const unitCost = (amount: unknown) => {
    const n = Number(amount);
    if (Math.abs(n) >= 0.01 || n === 0) return `${n.toFixed(2)} zł`;
    const text = n.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
    return `${text} zł`;
  };
  // A price per unit below one currency unit keeps its places.
  const unitPrice = (amount: unknown) => {
    const n = Number(amount);
    const places = Math.abs(n) < 1 ? 6 : 2;
    return `${n.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: places,
    })} zł`;
  };
  return {
    useMoney: () => (amount: unknown) => `${Number(amount).toFixed(2)} zł`,
    useUnitCost: () => unitCost,
    useUnitPrice: () => unitPrice,
    unitResult,
  };
});

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return { ...actual, useNavigate: () => mocks.navigate };
});

vi.mock("@/modules/maker/api/products", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/modules/maker/api/products")>();
  return {
    ...actual,
    makerProductsApi: {
      ...actual.makerProductsApi,
      get: vi.fn(async () => ({
        product_template_id: "tpl-bread",
        name: "Bread",
      })),
    },
  };
});

vi.mock("@/modules/maker/api/bom", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/modules/maker/api/bom")>();
  return {
    ...actual,
    bomApi: {
      ...actual.bomApi,
      templateIdsWithBom: vi.fn().mockResolvedValue({ template_ids: [] }),
    },
  };
});

// The tools behind More are sheets of their own, with their own tests.
vi.mock("@/modules/maker/components/PricingCalculator", () => ({
  PricingCalculator: (props: Record<string, unknown>) => {
    pricingProps.current = props;
    return null;
  },
}));
vi.mock("@/modules/maker/components/ProductionPreviewSheet", () => ({
  ProductionPreviewSheet: () => null,
}));

const shortageWarning = {
  response: {
    status: 422,
    data: {
      detail: {
        error: "shortage_warning",
        shortages: [
          {
            child_template_id: "tpl-flour",
            child_template_name: "Flour",
            needed: "5.000000",
            available: "0",
            shortage: "5.000000",
            uom_symbol: "kg",
            convertible: true,
          },
        ],
      },
    },
  },
};

const STORAGES = [
  { id: "loc-1", name: "Warehouse", path: "Site A" },
  { id: "loc-2", name: "Shelf B", path: "Receiving / Dock" },
];

/** What the stock picker has to offer, as `useLocationOffer` answers it. */
function offer(
  places: { id: string; name: string; path?: string }[],
  extra: Record<string, unknown> = {},
) {
  mocks.places = places;
  mocks.offer = {
    total: places.length,
    first: places.slice(0, 2),
    emptyReason: places.length === 0 ? "nothing-to-offer" : null,
    isError: false,
    error: null,
    refetch: vi.fn(),
    ...extra,
  };
}

/** One batch of the recipe: what the page asks the product first. */
const RECIPE_BATCH = {
  recipe_id: "recipe-1",
  method: "WEIGHT",
  batch_yield_qty: "1",
  output_uom_symbol: "kg",
  ingredients: [],
};

beforeEach(() => {
  offer(STORAGES);
});

/** Opens the page for bread and waits for its first question. */
async function openStart({
  plan = false,
  made = false,
}: {
  plan?: boolean;
  made?: boolean;
} = {}) {
  const query = `product=tpl-bread&recipe=recipe-1${plan ? "&plan=1" : ""}`;
  render(
    <QueryWrapper>
      <MemoryRouter initialEntries={[`/maker/production/new?${query}`]}>
        <ProductionStartPage />
      </MemoryRouter>
    </QueryWrapper>,
  );
  await waitFor(() =>
    expect(
      screen.queryByTestId("maker-start-card") ?? screen.queryByRole("alert"),
    ).toBeInTheDocument(),
  );
  if (made) fireEvent.click(screen.getByTestId("maker-create-made-toggle"));
}

/** The server refusing a request with its own code, as axios hands it on. */
function refusal(code: string, message: string): AxiosError {
  return new AxiosError(
    "Request failed with status code 400",
    AxiosError.ERR_BAD_REQUEST,
    undefined,
    undefined,
    {
      data: { detail: { code, message } },
      status: 400,
      statusText: "Bad Request",
      headers: new AxiosHeaders(),
      config: {} as InternalAxiosRequestConfig,
    },
  );
}

function typeQuantity(value: string) {
  fireEvent.change(screen.getByTestId("maker-create-qty-input"), {
    target: { value },
  });
}

/** Opens the storage combobox and picks the option by its visible name. */
function pickStorage(name: string, query?: string) {
  fireEvent.click(screen.getByRole("combobox", { name: "To location" }));
  if (query !== undefined) {
    fireEvent.change(screen.getByPlaceholderText("Search by name or path…"), {
      target: { value: query },
    });
  }
  fireEvent.click(screen.getByText(name));
}

describe("ProductionStartPage — shortage strategy flows", () => {
  beforeEach(() => {
    mocks.mutate.mockReset();
    mocks.navigate.mockReset();
    mocks.preview.data = undefined;
  });

  it("WARN: shows the shortage modal, then re-posts with confirm_shortage", async () => {
    mocks.mutate.mockImplementation((payload, callbacks) => {
      if (!payload.confirm_shortage) {
        callbacks.onError(shortageWarning);
      } else {
        callbacks.onSuccess({ id: "order-1" });
      }
    });

    await openStart({ plan: true });
    typeQuantity("5");
    pickStorage("Warehouse");
    fireEvent.click(screen.getByTestId("maker-create-submit-button"));

    // First attempt: no confirm flag → backend warning → modal shown.
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0][0].confirm_shortage).toBe(false);
    expect(screen.getByText("Some ingredients are short")).toBeInTheDocument();

    // Confirm → re-POST with confirm_shortage=true.
    fireEvent.click(screen.getByRole("button", { name: "Plan anyway" }));
    expect(mocks.mutate).toHaveBeenCalledTimes(2);
    expect(mocks.mutate.mock.calls[1][0].confirm_shortage).toBe(true);
    expect(mocks.navigate).toHaveBeenCalledWith("/maker/production/order-1", {
      replace: true,
    });
  });

  it("BLOCK: shows the danger modal and never creates the order", async () => {
    mocks.mutate.mockImplementation((_payload, callbacks) => {
      callbacks.onError({
        response: {
          status: 422,
          data: {
            detail: {
              error: "shortage_blocked",
              shortages: shortageWarning.response.data.detail.shortages,
            },
          },
        },
      });
    });

    await openStart({ plan: true });
    typeQuantity("5");
    pickStorage("Warehouse");
    fireEvent.click(screen.getByTestId("maker-create-submit-button"));

    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("Cannot create — ingredients missing"),
    ).toBeInTheDocument();
    // BLOCK offers no "Plan anyway" action.
    expect(
      screen.queryByRole("button", { name: "Plan anyway" }),
    ).not.toBeInTheDocument();

    // Closing the modal must not retry the create.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});

describe("ProductionStartPage — the steps did not load", () => {
  afterEach(() => {
    mocks.recipe = { data: undefined };
  });

  it("says so, with a retry, instead of listing only the weighing", async () => {
    const refetch = vi.fn();
    mocks.recipe = {
      data: undefined,
      isError: true,
      error: new Error("unreachable"),
      refetch,
    };
    await openStart();

    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalled();
    expect(
      screen.queryByTestId("maker-step-ahead-finish"),
    ).not.toBeInTheDocument();
  });
});

describe("ProductionStartPage — what the run takes did not load", () => {
  afterEach(() => {
    mocks.preview.error = null;
  });

  it("does not start blind, and asks again", async () => {
    mocks.preview.data = undefined;
    mocks.preview.error = new Error("Network Error");
    await openStart();
    typeQuantity("1");
    pickStorage("Warehouse");

    expect(screen.getByTestId("maker-create-submit-button")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.preview.refetch).toHaveBeenCalled();
  });
});

describe("ProductionStartPage — nowhere to put the batch", () => {
  it("keeps the picker on the form and offers to create the first location", async () => {
    // The picker stays on the form: the way forward, creating the first location
    // without leaving the page, sits under the control, so the hint asks
    // for a control that is on the screen.
    offer([]);
    await openStart();

    expect(
      screen.getByRole("combobox", { name: "To location" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create location" }),
    ).toBeInTheDocument();
  });

  it("names the module-data switch when the existing locations are hidden, and still offers to create one", async () => {
    // Every location the organization has belongs to a module, so the scoped
    // picker is empty while the flat list is not. The note names the setting
    // that keeps them out and links to it; creating a new location stays the
    // primary way to finish the order.
    offer([], { emptyReason: "module-data-hidden" });
    await openStart();

    expect(
      screen.getByRole("combobox", { name: "To location" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/belong to a module/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create location" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /open settings/i }),
    ).toBeInTheDocument();
  });

  it("asks for a stock flow's set, so the empty note never blames the switch", async () => {
    // Every location the organization has belongs to a module, so the scoped
    // picker is empty while the flat list is not. This flow hides those
    // places with its own purpose — the switch would reveal nothing in this
    // page — so the note under the picker names the way out that works:
    // create a location, right here.
    mocks.scope.mockClear();
    offer([]);
    await openStart();

    expect(mocks.scope).toHaveBeenCalledWith({
      purpose: "stock",
      excludeHeldBack: true,
    });
    expect(
      screen.getByRole("combobox", { name: "To location" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create location" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /open settings/i }),
    ).not.toBeInTheDocument();
  });
});

describe("ProductionStartPage — target location picker", () => {
  beforeEach(() => {
    mocks.mutate.mockReset();
    mocks.navigate.mockReset();
  });

  it("narrows the list by the location path, not just its name", async () => {
    mocks.madeMutate.mockImplementation((_payload, callbacks) =>
      callbacks.onSuccess({ id: "order-2" }),
    );

    await openStart({ made: true });
    typeQuantity("2");
    pickStorage("Shelf B", "receiving");
    fireEvent.click(screen.getByTestId("maker-create-submit-button"));

    expect(mocks.madeMutate.mock.calls[0][0].output_location_id).toBe("loc-2");
  });

  it("asks for a stock flow's places, so a module's racks are never offered", async () => {
    // The walkthrough was offered the equipment module's server racks as the
    // place to put plum butter, with the organization showing module data in
    // its lists. The picker is asked with the stock purpose, which keeps a
    // module's places out whatever the lists mix.
    mocks.scope.mockClear();

    await openStart();

    expect(mocks.scope).toHaveBeenCalledWith({
      purpose: "stock",
      excludeHeldBack: true,
    });
  });

  it("takes the only warehouse location without asking", async () => {
    offer([STORAGES[0]]);
    mocks.madeMutate.mockImplementation((_payload, callbacks) =>
      callbacks.onSuccess({ id: "order-3" }),
    );
    await openStart({ made: true });
    typeQuantity("2");
    fireEvent.click(screen.getByTestId("maker-create-submit-button"));

    expect(mocks.madeMutate.mock.calls[0][0].output_location_id).toBe("loc-1");
  });
});

describe("ProductionStartPage — pricing a run sized by its ingredients", () => {
  it("gives the calculator what went into the run, not only its output", async () => {
    pricingProps.current = undefined;
    offer(STORAGES);
    estimates.batch = {
      recipe_id: "recipe-1",
      method: "WEIGHT",
      batch_yield_qty: "1",
      output_uom_symbol: "kg",
      ingredients: [
        {
          template_id: "tpl-pork",
          name: "Pork",
          batch_qty: "1",
          uom_id: "uom-kg",
          uom_symbol: "kg",
          unit_options: [],
          grams_per_unit: "1000",
          qty_step: "0.001",
        },
      ],
    };
    estimates.live = {
      recipe_id: "recipe-1",
      method: "WEIGHT",
      batch_yield_qty: "1",
      planned_qty: "1.7",
      batches: "1.7",
      ingredients: [],
    };
    await openStart();
    fireEvent.change(
      await screen.findByTestId("maker-ingredient-qty-tpl-pork"),
      { target: { value: "1.7" } },
    );
    pickStorage("Warehouse");

    await waitFor(() =>
      expect(pricingProps.current?.fromIngredients).toBeTruthy(),
    );
    fireEvent.click(screen.getByTestId("maker-create-pricing-button"));
    expect(pricingProps.current).toMatchObject({
      recipeId: "recipe-1",
      outputLocationId: "loc-1",
      fromIngredients: {
        method: "WEIGHT",
        ingredients: [
          { template_id: "tpl-pork", qty: "1.7", uom_id: "uom-kg" },
        ],
      },
    });
  });

  it("hands the calculator the planned quantity at the three places a run keeps", async () => {
    pricingProps.current = undefined;
    offer(STORAGES);
    estimates.batch = {
      recipe_id: "recipe-1",
      method: "WEIGHT",
      batch_yield_qty: "12",
      output_uom_symbol: "kg",
      ingredients: [
        {
          template_id: "tpl-pork",
          name: "Pork",
          batch_qty: "1",
          uom_id: "uom-kg",
          uom_symbol: "kg",
          unit_options: [],
          grams_per_unit: "1000",
          qty_step: "0.001",
        },
      ],
    };
    estimates.live = {
      recipe_id: "recipe-1",
      method: "WEIGHT",
      batch_yield_qty: "12",
      planned_qty: "12.0001",
      batches: "1",
      ingredients: [],
    };
    await openStart();
    fireEvent.change(
      await screen.findByTestId("maker-ingredient-qty-tpl-pork"),
      { target: { value: "1" } },
    );
    pickStorage("Warehouse");
    await waitFor(() =>
      expect(pricingProps.current?.fromIngredients).toBeTruthy(),
    );
    fireEvent.click(screen.getByTestId("maker-create-pricing-button"));
    expect(pricingProps.current).toMatchObject({ producedQty: "12" });
  });

  it("tells the calculator when a missing quantity leaves only the recipe to price", async () => {
    pricingProps.current = undefined;
    offer(STORAGES);
    estimates.batch = {
      recipe_id: "recipe-1",
      method: "WEIGHT",
      batch_yield_qty: "1",
      output_uom_symbol: "kg",
      ingredients: [
        {
          template_id: "tpl-pork",
          name: "Pork",
          batch_qty: "1",
          uom_id: "uom-kg",
          uom_symbol: "kg",
          unit_options: [],
          grams_per_unit: "1000",
          qty_step: "0.001",
        },
      ],
    };
    estimates.live = {
      recipe_id: "recipe-1",
      method: "WEIGHT",
      batch_yield_qty: "1",
      planned_qty: "1.7",
      batches: "1.7",
      ingredients: [],
    };
    await openStart();
    const quantity = await screen.findByTestId("maker-ingredient-qty-tpl-pork");
    fireEvent.change(quantity, { target: { value: "1.7" } });
    pickStorage("Warehouse");
    await waitFor(() =>
      expect(pricingProps.current?.fromIngredients).toBeTruthy(),
    );

    fireEvent.change(quantity, { target: { value: "" } });

    await waitFor(() => {
      expect(pricingProps.current?.fromIngredients).toBeNull();
      expect(pricingProps.current?.pricesRecipe).toBe(true);
    });
  });
});

describe("ProductionStartPage — one action on the card", () => {
  it("keeps the preview and the price calculator behind More", async () => {
    await openStart();
    const more = within(screen.getByTestId("maker-create-more"));

    expect(more.getByTestId("maker-create-preview-button")).toBeInTheDocument();
    expect(more.getByTestId("maker-create-pricing-button")).toBeInTheDocument();
    expect(
      more.queryByTestId("maker-create-submit-button"),
    ).not.toBeInTheDocument();
  });
});

describe("ProductionStartPage — what is still missing", () => {
  it("says it beside the button, one thing at a time", async () => {
    await openStart();
    const submit = screen.getByTestId("maker-create-submit-button");

    // One batch of the recipe is proposed, so only the place is missing.
    expect(submit).toHaveAccessibleDescription("Choose where it goes.");
    expect(submit).toBeDisabled();
    typeQuantity("0");
    expect(submit).toHaveAccessibleDescription(
      "Enter a quantity greater than zero.",
    );
    typeQuantity("2");
    pickStorage("Warehouse");

    expect(submit).not.toHaveAccessibleDescription();
    expect(submit).toBeEnabled();
  });
});

/** 2.36 kg of pork belly estimates 1.89 kg of bread; it can give no more. */
const BELLY_ESTIMATE: EstimateRead = {
  recipe_id: "recipe-1",
  method: "WEIGHT",
  batch_yield_qty: "1.89",
  output_uom_symbol: "kg",
  ingredients: [
    {
      template_id: "tpl-belly",
      name: "Pork belly",
      batch_qty: "2.36",
      uom_id: "uom-kg",
      uom_symbol: "kg",
      unit_options: [],
      grams_per_unit: "1000",
      qty_step: "0.001",
    },
  ],
  planned_qty: "1.89",
  batches: "1",
  weight_in_g: "2360",
  batch_weight_g: "2360",
  put_in_qty: "2.36",
  limiting_template_id: null,
  limiting_name: null,
  skipped: [],
  problem: null,
  unweighed: [],
  mismatched: [],
  fractional: [],
  class_split: [],
};

const PLUM_PREVIEW = {
  output_template_id: "tpl-bread",
  planned_qty: "20",
  planned_uom_symbol: "kg",
  total_cost: "159.00",
  entries: [],
  missing_cost_lines: [],
  recipe_state: "has_lines",
  recipe_id: "recipe-1",
  batch_yield_qty: "1",
  fixed_cost: "9.00",
  unit_cost: "7.9500",
  reference_price: "18.00",
  result_per_unit: "10.05",
  has_shortage: true,
  ingredients: [
    {
      child_template_id: "tpl-plums",
      child_template_name: "Damson Plums",
      needed: "22",
      available: "18",
      shortage: "4",
      uom_symbol: "kg",
      convertible: true,
    },
    {
      child_template_id: "tpl-sugar",
      child_template_name: "Cane Sugar",
      needed: "9",
      available: "25",
      shortage: "0",
      uom_symbol: "kg",
      convertible: true,
    },
  ],
};

describe("ProductionStartPage — already made, in one step", () => {
  beforeEach(() => {
    mocks.mutate.mockReset();
    mocks.madeMutate.mockReset();
    mocks.addMutate.mockReset();
    mocks.navigate.mockReset();
    mocks.previewRequests.length = 0;
    mocks.preview.data = PLUM_PREVIEW;
  });

  it("says a short ingredient is on hold rather than none in stock", async () => {
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      ingredients: [
        {
          ...PLUM_PREVIEW.ingredients[0],
          available: "0",
          shortage: "22",
          held: "30",
        },
      ],
    };
    await openStart({ made: true });
    typeQuantity("20");
    pickStorage("Warehouse");

    const weigh = screen.getByTestId("maker-weigh-tpl-plums");
    expect(weigh).toHaveTextContent("on hold: 30 kg");
    expect(weigh).not.toHaveTextContent("none in stock");
    expect(screen.getByTestId("maker-start-shortage")).toHaveTextContent(
      "on hold: 30 kg",
    );
  });

  it("plans only, for an account without items:write", async () => {
    // Taking or recording stock asks for items:write.
    writeAccess.items = false;
    await openStart();
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(
      screen.queryByTestId("maker-create-made-toggle"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("maker-create-submit-button")).toHaveTextContent(
      "Plan it",
    );
  });

  it("records a run already made, in the product's unit", async () => {
    mocks.madeMutate.mockImplementation((_payload, callbacks) =>
      callbacks.onSuccess({ id: "order-9" }),
    );
    await openStart({ made: true });
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(screen.getByText("kg")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("maker-create-submit-button"));

    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(mocks.madeMutate).toHaveBeenCalledTimes(1);
    const payload = mocks.madeMutate.mock.calls[0][0];
    expect(payload.planned_qty).toBe("20");
    expect(payload.recipe_id).toBe("recipe-1");
    expect(payload).not.toHaveProperty("production_date");
    expect(mocks.navigate).toHaveBeenCalledWith("/maker/production/order-9", {
      replace: true,
    });
  });

  it("lists what each ingredient used and records the amount typed", async () => {
    server.use(
      http.get("*/api/v1/maker/production/ingredient-batches", () =>
        HttpResponse.json({
          ingredients: [
            {
              template_id: "tpl-sugar",
              template_name: "Cane Sugar",
              uom_symbol: "kg",
              needed: "9.0000",
              plan: [],
              batches: [],
            },
          ],
        }),
      ),
    );
    mocks.preview.data = { ...PLUM_PREVIEW, consumption_rule: "ALLOW" };
    await openStart({ made: true });
    typeQuantity("20");
    pickStorage("Warehouse");

    // The amount to weigh opens to what was really put in.
    fireEvent.click(await screen.findByTestId("maker-weigh-amount-tpl-sugar"));
    const sugar = screen.getByTestId(
      "maker-used-tpl-sugar",
    ) as HTMLInputElement;
    expect(sugar.value).toBe("9");
    fireEvent.change(sugar, { target: { value: "8.5" } });

    // The list and the cost the form shows are the server's answer to the
    // run with these amounts, not the recipe's answer without them.
    await waitFor(() =>
      expect(mocks.previewRequests.at(-1)).toMatchObject({
        used: [{ template_id: "tpl-sugar", qty: "8.5000" }],
      }),
    );
    fireEvent.click(screen.getByTestId("maker-create-submit-button"));

    expect(mocks.madeMutate.mock.calls[0][0].used).toEqual([
      { template_id: "tpl-sugar", qty: "8.5000" },
    ]);
  });

  it("does not start while the batch picked cannot give what the run needs", async () => {
    const batch = (id: string, available: string) => ({
      lot_id: id,
      lot_name: id,
      available,
    });
    server.use(
      http.get("*/api/v1/maker/production/ingredient-batches", () =>
        HttpResponse.json({
          ingredients: [
            {
              template_id: "tpl-sugar",
              template_name: "Cane Sugar",
              uom_symbol: "kg",
              needed: "9.0000",
              plan: [],
              batches: [batch("small", "4.0000"), batch("large", "20.0000")],
            },
          ],
        }),
      ),
    );
    await openStart();
    typeQuantity("20");
    pickStorage("Warehouse");
    fireEvent.click(screen.getByTestId("maker-create-more-toggle"));
    const picker = await screen.findByTestId("maker-batch-select-tpl-sugar");
    const start = screen.getByTestId("maker-create-submit-button");
    await waitFor(() => expect(start).toBeEnabled());

    fireEvent.change(picker, { target: { value: "small" } });
    expect(start).toBeDisabled();
    fireEvent.change(picker, { target: { value: "large" } });
    expect(start).toBeEnabled();
  });

  it("writes the unit as the interface language does", async () => {
    mocks.preview.data = { ...PLUM_PREVIEW, planned_uom_symbol: "pcs" };
    await openStart();
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(screen.getByText("pcs.")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("maker-create-more")).getByText(
        "Costs you 7.95 zł per pcs. · 159.00 zł in total",
      ),
    ).toBeInTheDocument();
  });

  it("keeps a gram-priced batch's cost per unit below a grosz", async () => {
    // The preview's per-unit cost is the run's: 0.007 a gram, not 0.01.
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      planned_uom_symbol: "g",
      total_cost: "0.14",
      unit_cost: "0.0070",
      reference_price: null,
      result_per_unit: null,
    };
    await openStart();
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(
      within(screen.getByTestId("maker-create-more")).getByText(
        "Costs you 0.007 zł per g · 0.14 zł in total",
      ),
    ).toBeInTheDocument();
  });

  it("shows the unit cost at two places, not six decimals", async () => {
    // 0.932021 a piece is money: the preview said "0.932021 zł za szt.".
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      planned_uom_symbol: "pcs",
      total_cost: "11.18",
      unit_cost: "0.932021",
      reference_price: null,
      result_per_unit: null,
    };
    await openStart();
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(
      within(screen.getByTestId("maker-create-more")).getByText(
        "Costs you 0.93 zł per pcs. · 11.18 zł in total",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/0[.,]932021/)).not.toBeInTheDocument();
  });

  it("reads the run's total from the batch cost, not the rounded rate", async () => {
    // 0.0018 a gram over 675 g costs 1.19; the four-place rate times the
    // quantity drifts to 1.22, disagreeing with the lines it was costed at.
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      planned_qty: "675",
      planned_uom_symbol: "g",
      total_cost: "1.19",
      unit_cost: "0.0018",
      reference_price: null,
      result_per_unit: null,
    };
    await openStart();
    typeQuantity("675");
    pickStorage("Warehouse");

    expect(
      within(screen.getByTestId("maker-create-more")).getByText(
        "Costs you 0.0018 zł per g · 1.19 zł in total",
      ),
    ).toBeInTheDocument();
  });

  it("asks before a navigation throws away what was typed", async () => {
    await openStart();
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();

    typeQuantity("20");

    expect(useFormGuardStore.getState().dirtyForm).toBe("The batch");
  });

  it("sends the batch named for the output, and none when the field is left empty", async () => {
    await openStart({ made: true });
    typeQuantity("20");
    pickStorage("Warehouse");
    fireEvent.click(screen.getByTestId("maker-create-submit-button"));
    expect(mocks.madeMutate.mock.calls[0][0].output_lot_name).toBeNull();

    fireEvent.change(screen.getByLabelText("Number for the label (optional)"), {
      target: { value: "  B-01 " },
    });
    fireEvent.click(screen.getByTestId("maker-create-submit-button"));

    expect(mocks.madeMutate.mock.calls[1][0].output_lot_name).toBe("B-01");
  });

  it("dates the batch today plus the shelf life, and never asks a home for a batch code", async () => {
    activeProfile.seed_profile = "food_home";
    mocks.preview.data = { ...PLUM_PREVIEW, shelf_life_days: 10 };
    try {
      await openStart({ made: true });
      typeQuantity("20");
      pickStorage("Warehouse");

      expect(
        screen.queryByLabelText("Number for the label (optional)"),
      ).toBeNull();
      fireEvent.click(screen.getByTestId("maker-create-submit-button"));

      const payload = mocks.madeMutate.mock.calls[0][0];
      expect(payload.best_before).toBe(keepsUntil(10, todayIso()));
      expect(payload.output_lot_name).toBeNull();
    } finally {
      activeProfile.seed_profile = "clean_core";
    }
  });

  it("shows need, have and short before saving, and what a shortage means", async () => {
    await openStart({ made: true });
    typeQuantity("20");
    pickStorage("Warehouse");

    const plums = screen.getByTestId("maker-weigh-tpl-plums");
    expect(plums).toHaveTextContent("22 kg");
    expect(plums).toHaveTextContent("you have 18 kg");
    expect(screen.getByTestId("maker-weigh-tpl-sugar")).not.toHaveTextContent(
      "you have",
    );
    const missing = screen.getByTestId("maker-start-shortage");
    expect(missing).toHaveTextContent("Damson Plums4 kg");
    expect(missing).toHaveTextContent("put up for a count");
    expect(
      screen.queryByTestId("maker-create-add-shortfall"),
    ).not.toBeInTheDocument();
    const more = within(screen.getByTestId("maker-create-more"));
    expect(
      more.getByText("Costs you 7.95 zł per kg · 159.00 zł in total"),
    ).toBeInTheDocument();
    expect(
      more.getByText(
        "You sell at 18.00 zł, which leaves 10.05 zł on each kg you make.",
      ),
    ).toBeInTheDocument();
  });

  it("warns of a shortage and starts all the same", async () => {
    await openStart();
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(screen.getByTestId("maker-start-shortage")).toHaveTextContent(
      "You can start anyway.",
    );
    const submit = screen.getByTestId("maker-create-submit-button");
    expect(submit).toBeEnabled();
    fireEvent.click(submit);

    expect(mocks.startMutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(mocks.madeMutate).not.toHaveBeenCalled();
  });

  it("keeps a gram product's result per unit below a grosz", async () => {
    // 0.0093 zł on each gram is a real margin; the currency's two places
    // read it as 0.01, a tenth more than the run earns.
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      planned_qty: "675",
      planned_uom_symbol: "g",
      total_cost: "0.47",
      unit_cost: "0.0007",
      reference_price: "0.01",
      result_per_unit: "0.0093",
    };
    await openStart();
    typeQuantity("675");
    pickStorage("Warehouse");
    const needs = screen.getByTestId("maker-create-more");

    expect(
      within(needs).getByText(
        "You sell at 0.01 zł, which leaves 0.0093 zł on each g you make.",
      ),
    ).toBeInTheDocument();
  });

  it("keeps a reference price below one złoty at its typed rate", async () => {
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      planned_qty: "675",
      planned_uom_symbol: "g",
      total_cost: "0.47",
      unit_cost: "0.0007",
      reference_price: "0.125",
      result_per_unit: "0.1243",
    };
    await openStart();
    typeQuantity("675");
    pickStorage("Warehouse");
    const needs = screen.getByTestId("maker-create-more");

    expect(
      within(needs).getByText(
        "You sell at 0.125 zł, which leaves 0.1243 zł on each g you make.",
      ),
    ).toBeInTheDocument();
  });

  it("works the margin out from the price and cost the sentence prints", async () => {
    // 0.125 zł against a cost printed as 0.93 zł: the loss is 0.805, not the
    // 0.8092 the server's unrounded cost gave.
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      total_cost: "11.18",
      unit_cost: "0.930983",
      reference_price: "0.125",
      result_per_unit: "-0.8092",
    };
    await openStart();
    typeQuantity("20");
    pickStorage("Warehouse");
    const needs = screen.getByTestId("maker-create-more");

    expect(
      within(needs).getByText("Costs you 0.93 zł per kg · 11.18 zł in total"),
    ).toBeInTheDocument();
    expect(
      within(needs).getByText(
        "You sell at 0.125 zł, which is 0.805 zł per kg below cost.",
      ),
    ).toBeInTheDocument();
    expect(within(needs).queryByText(/0\.8092/)).not.toBeInTheDocument();
  });

  it("shows a reference price below a grosz in the margin sentence", async () => {
    // The sale price is a per-unit rate like the cost it is measured
    // against: 0.001 zł a gram is a price, not 0.00.
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      planned_qty: "675",
      planned_uom_symbol: "g",
      total_cost: "0.47",
      unit_cost: "0.0007",
      reference_price: "0.001",
      result_per_unit: "0.0003",
    };
    await openStart();
    typeQuantity("675");
    pickStorage("Warehouse");
    const needs = screen.getByTestId("maker-create-more");

    expect(
      within(needs).getByText(
        "You sell at 0.001 zł, which leaves 0.0003 zł on each g you make.",
      ),
    ).toBeInTheDocument();
  });

  it("calls the reference price the shop's when the result is savings", async () => {
    // The reference price is the shop price for a savings organization; the
    // sentence said "You sell at 18.00 zł" to someone who sells nothing.
    mocks.settings = { reference_direction: "SAVINGS" };
    try {
      await openStart();
      typeQuantity("20");
      pickStorage("Warehouse");
      const needs = screen.getByTestId("maker-create-more");

      expect(
        within(needs).getByText(
          "In a shop it costs 18.00 zł; each kg you make saves 10.05 zł.",
        ),
      ).toBeInTheDocument();
      expect(within(needs).queryByText(/You sell at/)).not.toBeInTheDocument();
    } finally {
      mocks.settings = { reference_direction: "MARGIN" };
    }
  });

  it("heads the total, not a per-kilogram cost, while an ingredient has no price", async () => {
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      total_cost: "0.25",
      unit_cost: "0.1300",
      reference_price: null,
      result_per_unit: null,
      entries: [
        {
          child_template_id: "tpl-bacon",
          child_template_name: "Pork jowl",
          consumed_qty: "1",
          unit: "kg",
          unit_cost: "0.25",
          cost: "0.25",
          percentage_of_total: "100",
          cost_source: "last_purchase",
        },
        {
          child_template_id: "tpl-meat",
          child_template_name: "Beef",
          consumed_qty: "1",
          unit: "kg",
          unit_cost: null,
          cost: null,
          percentage_of_total: null,
          cost_source: "none",
        },
      ],
      missing_cost_lines: ["tpl-meat"],
    };
    await openStart();
    typeQuantity("20");
    pickStorage("Warehouse");

    const needs = screen.getByTestId("maker-create-more");
    // A per-kilogram figure from salt alone is read as the meat's cost and a
    // margin is set against it; the preview states the partial total and
    // names the meat to price instead.
    expect(within(needs).queryByText(/per kg/i)).not.toBeInTheDocument();
    expect(within(needs).queryByText(/Costs you/i)).not.toBeInTheDocument();
    expect(within(needs).getByText(/Total cost:/)).toHaveTextContent(/0\.25/);
    expect(within(needs).getByText("No price yet: Beef")).toBeInTheDocument();
  });

  it("plans the run for a day and offers the shortfall to the shopping list", async () => {
    mocks.mutate.mockImplementation((_payload, callbacks) =>
      callbacks.onSuccess({ id: "order-10" }),
    );
    await openStart({ plan: true });
    typeQuantity("20");
    pickStorage("Warehouse");

    const add = screen.getByRole("button", {
      name: "Add 4 kg of Damson Plums to the shopping list",
    });
    fireEvent.click(add);
    expect(mocks.addMutate.mock.calls[0][0]).toMatchObject({
      output_template_id: "tpl-bread",
      planned_qty: "20",
      output_location_id: "loc-1",
    });

    fireEvent.click(screen.getByTestId("maker-create-submit-button"));
    expect(mocks.madeMutate).not.toHaveBeenCalled();
    expect(mocks.mutate.mock.calls[0][0].production_date).toMatch(
      /^\d{4}-\d{2}-\d{2}$/,
    );
  });

  it("offers the shortfall at the quantity the list will receive", async () => {
    // The list is shopped in the ingredient's unit and asks for a whole piece
    // when the run is half a piece short. The button promises the amount the
    // line holds: a raw 1.5 would not match the 2 written.
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      ingredients: [
        {
          ...PLUM_PREVIEW.ingredients[0],
          needed: "1.5",
          available: "0",
          shortage: "1.5",
          uom_symbol: "pcs",
          to_buy: "2",
          to_buy_uom_symbol: "pcs",
        },
      ],
    };
    await openStart({ plan: true });
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(
      screen.getByRole("button", {
        name: "Add 2 pcs. of Damson Plums to the shopping list",
      }),
    ).toBeInTheDocument();
  });

  it("has no shortage to show when everything is in stock", async () => {
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      has_shortage: false,
      ingredients: [PLUM_PREVIEW.ingredients[1]],
    };
    await openStart();
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(screen.getByTestId("maker-weigh-tpl-sugar")).toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-start-shortage"),
    ).not.toBeInTheDocument();
  });

  it("asks before recording a run from ingredients far above what they can give", async () => {
    estimates.batch = BELLY_ESTIMATE;
    estimates.live = BELLY_ESTIMATE;
    mocks.madeMutate.mockImplementation((_payload, callbacks) =>
      callbacks.onSuccess({ id: "order-9" }),
    );
    try {
      await openStart({ made: true });
      await screen.findByTestId("maker-ingredient-qty-tpl-belly");
      fireEvent.change(screen.getByTestId("maker-create-came-out"), {
        target: { value: "800" },
      });
      pickStorage("Warehouse");

      const notice = await screen.findByTestId("maker-overproduction-notice");
      expect(notice.textContent).toContain("estimated from the ingredients");
      expect(notice.textContent).toContain("went into this batch");
      const save = screen.getByRole("button", {
        name: "Save as made",
      }) as HTMLButtonElement;
      expect(save.disabled).toBe(true);

      fireEvent.click(screen.getByTestId("maker-overproduction-confirm"));
      await waitFor(() => expect(save.disabled).toBe(false));
      fireEvent.click(save);

      expect(mocks.madeMutate).toHaveBeenCalledTimes(1);
      expect(mocks.madeMutate.mock.calls[0][0].actual_qty).toBe("800");
    } finally {
      estimates.batch = undefined;
      estimates.live = undefined;
      vi.restoreAllMocks();
    }
  });
});

describe("ProductionStartPage — an amount corrected by hand", () => {
  const unit = (symbol: string, factor: string) => ({
    id: symbol,
    symbol,
    factor,
  });
  const line = (id: string, name: string, batch: string, own: string) => ({
    template_id: id,
    name,
    batch_qty: batch,
    uom_id: own,
    uom_symbol: own,
    unit_options:
      own === "l"
        ? [unit("l", "1"), unit("ml", "0.001"), unit("cup", "0.25")]
        : [unit(own, "1")],
    grams_per_unit: own === "kg" ? "1000" : null,
    qty_step: "0.001",
  });

  beforeEach(() => {
    mocks.startMutate.mockReset();
    estimates.batch = {
      ...RECIPE_BATCH,
      method: "LIMITING",
      batch_yield_qty: "10",
      output_uom_symbol: "pcs",
      ingredients: [
        line("tpl-flour", "Flour", "5", "kg"),
        line("tpl-water", "Water", "3.4", "l"),
      ],
    };
    estimates.live = { ...(estimates.batch as object), planned_qty: "10" };
    const need = (id: string, name: string, needed: number, own: string) => ({
      child_template_id: id,
      child_template_name: name,
      needed: String(needed),
      available: "50",
      shortage: "0",
      uom_symbol: own,
      convertible: true,
    });
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      planned_uom_symbol: "pcs",
      consumption_rule: "ALLOW",
      ingredients: [
        need("tpl-flour", "Flour", 5, "kg"),
        need("tpl-water", "Water", 3.4, "l"),
      ],
    };
    // The plan of the quantity asked for: 340 ml of water a loaf.
    server.use(
      http.get(
        "*/api/v1/maker/production/ingredient-batches",
        ({ request }) => {
          const loaves = Number(
            new URL(request.url).searchParams.get("planned_qty"),
          );
          const plan = (id: string, name: string, each: number, own: string) =>
            ({
              template_id: id,
              template_name: name,
              uom_symbol: own,
              needed: (each * loaves).toFixed(4),
              plan: [],
              batches: [],
            }) as const;
          return HttpResponse.json({
            ingredients: [
              plan("tpl-flour", "Flour", 0.5, "kg"),
              plan("tpl-water", "Water", 0.34, "l"),
            ],
          });
        },
      ),
    );
  });
  afterEach(() => {
    mocks.preview.data = undefined;
  });

  /** Opens the page for ten loaves and corrects the water. */
  async function correctWater(litres: string) {
    await openStart();
    typeQuantity("10");
    pickStorage("Warehouse");
    fireEvent.click(await screen.findByTestId("maker-weigh-amount-tpl-water"));
    fireEvent.change(screen.getByTestId("maker-used-tpl-water"), {
      target: { value: litres },
    });
  }

  const shownWater = () =>
    screen
      .getByTestId("maker-weigh-amount-tpl-water")
      .textContent?.replace(/\s/g, " ");

  async function startIt() {
    const submit = screen.getByTestId("maker-create-submit-button");
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    return mocks.startMutate.mock.calls[0][0];
  }

  it("stands when the run is made another size", async () => {
    await correctWater("3");
    typeQuantity("9");
    // The flour, which nobody corrected, is now of nine loaves.
    await waitFor(() =>
      expect(
        screen.getByTestId("maker-weigh-amount-tpl-flour"),
      ).toHaveTextContent("4.5 kg"),
    );

    const started = await startIt();
    expect(shownWater()).toBe("3 l");
    expect(started).toMatchObject({
      planned_qty: "9",
      used: [{ template_id: "tpl-water", qty: "3.0000" }],
    });
  });

  it("is sent even when it is what the size before took", async () => {
    await correctWater("3");
    fireEvent.change(screen.getByTestId("maker-used-tpl-water"), {
      target: { value: "3.4" },
    });
    typeQuantity("9");
    // Not before the page knows what nine loaves take.
    expect(screen.getByTestId("maker-create-submit-button")).toBeDisabled();

    expect((await startIt()).used).toEqual([
      { template_id: "tpl-water", qty: "3.4000" },
    ]);
  });

  it("keeps its amount when the run becomes small enough for millilitres", async () => {
    await correctWater("1.2");
    typeQuantity("2");

    expect((await startIt()).used).toEqual([
      { template_id: "tpl-water", qty: "1.2000" },
    ]);
    expect(shownWater()).toBe("1,200 ml");
  });

  it("goes back to the recipe's amount when asked to", async () => {
    await correctWater("3");
    fireEvent.click(screen.getByTestId("maker-used-follow-tpl-water"));

    expect(shownWater()).toBe("3.4 l");
    expect((await startIt()).used).toBeUndefined();
  });

  it("comes along when the question is asked the other way round", async () => {
    await correctWater("3");
    fireEvent.click(screen.getByTestId("maker-create-ask-other"));

    expect(shownWater()).toBe("3 l");
    expect((await startIt()).from_ingredients.ingredients).toEqual([
      { template_id: "tpl-flour", qty: "5", uom_id: "kg" },
      { template_id: "tpl-water", qty: "3", uom_id: "l" },
    ]);
  });

  it("comes back with the question, in the unit it was typed in", async () => {
    await openStart();
    pickStorage("Warehouse");
    fireEvent.click(await screen.findByTestId("maker-create-ask-other"));
    fireEvent.click(await screen.findByTestId("maker-weigh-amount-tpl-water"));
    fireEvent.change(screen.getByLabelText("Unit of Water"), {
      target: { value: "cup" },
    });
    fireEvent.change(screen.getByTestId("maker-ingredient-qty-tpl-water"), {
      target: { value: "13" },
    });
    fireEvent.click(screen.getByTestId("maker-create-ask-other"));

    // Thirteen cups of a quarter of a litre.
    await waitFor(() => expect(shownWater()).toBe("3.25 l"));
    expect((await startIt()).used).toEqual([
      { template_id: "tpl-water", qty: "3.2500" },
    ]);
  });
});

describe("ProductionStartPage — nothing to make it from", () => {
  // The button must not offer what the server refuses: a product with no
  // BOM is refused in both modes (no recipe to plan from), a BOM that lists
  // no ingredients only when saved as made — the run would put output on
  // the shelf against zero consumption. A planned draft of it is accepted;
  // its completion refuses until ingredients are added.
  beforeEach(() => {
    mocks.mutate.mockReset();
    mocks.madeMutate.mockReset();
  });

  it("offers only the way to a recipe for a product with none", async () => {
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      recipe_state: "no_recipe",
      recipe_id: null,
      ingredients: [],
    };
    await openStart();

    expect(screen.getByRole("alert")).toHaveTextContent(/no recipe/i);
    expect(
      screen.getByTestId("missing-recipe-create-link"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-create-submit-button"),
    ).not.toBeInTheDocument();
  });

  describe("before a place and an amount are given", () => {
    afterEach(() => {
      estimates.batchError = null;
    });

    it("knows the product has no recipe from its first batch being refused", async () => {
      // The preview needs a place and an amount; one batch of the recipe is
      // asked for first, and its refusal is the same answer, earlier.
      mocks.preview.data = undefined;
      estimates.batchError = refusal("PRODUCTION_NO_RECIPE", "No recipe.");
      await openStart();

      expect(screen.getByRole("alert")).toHaveTextContent(
        "“Bread” has no recipe yet",
      );
      expect(
        screen.queryByTestId("maker-create-submit-button"),
      ).not.toBeInTheDocument();
    });

    it("says the recipe did not load, and asks again, for any other failure", async () => {
      // A dropped connection says nothing about the recipe, and a question
      // without its ingredients would start a run nobody can weigh out.
      mocks.preview.data = undefined;
      estimates.batchError = new Error("Network Error");
      await openStart();

      expect(screen.getByRole("alert")).toHaveTextContent(
        "Could not load the recipe",
      );
      expect(screen.queryByTestId("maker-start-card")).not.toBeInTheDocument();
      expect(
        screen.queryByTestId("missing-recipe-create-link"),
      ).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(estimates.batchRetry).toHaveBeenCalled();
    });
  });

  it("does not record as made a BOM that lists no ingredients, and says why", async () => {
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      recipe_state: "empty",
      ingredients: [],
      has_shortage: false,
    };
    await openStart({ made: true });
    typeQuantity("1");
    pickStorage("Warehouse");

    const save = screen.getByTestId("maker-create-submit-button");
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(
      "Add ingredients to the recipe first",
    );
    fireEvent.click(save);
    expect(mocks.madeMutate).not.toHaveBeenCalled();
  });

  it("still plans a run on a BOM with no ingredients yet", async () => {
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      recipe_state: "empty",
      ingredients: [],
      has_shortage: false,
    };
    await openStart({ plan: true });
    typeQuantity("1");
    pickStorage("Warehouse");

    const plan = screen.getByTestId("maker-create-submit-button");
    expect(plan).toBeEnabled();
    expect(plan).not.toHaveAccessibleDescription();
  });
});

/** A closed run of bread, made again from its own page. */
async function openAgain(order: ReturnType<typeof productionOrder>) {
  mocks.again = order;
  render(
    <QueryWrapper>
      <MemoryRouter initialEntries={["/maker/production/new?again=ord-1"]}>
        <ProductionStartPage />
      </MemoryRouter>
    </QueryWrapper>,
  );
  await screen.findByTestId("maker-start-card");
}

describe("ProductionStartPage — made again", () => {
  beforeEach(() => {
    mocks.startMutate.mockReset();
    mocks.preview.data = undefined;
  });
  afterEach(() => {
    mocks.again = undefined;
  });

  it("asks for the main ingredient and starts each line at what went in", async () => {
    const line = (id: string, name: string, batch: string, unit: string) => ({
      template_id: id,
      name,
      batch_qty: batch,
      uom_id: unit,
      uom_symbol: unit,
      unit_options: [],
      grams_per_unit: unit === "kg" ? "1000" : "1",
      qty_step: "0.001",
    });
    estimates.batch = {
      ...RECIPE_BATCH,
      batch_yield_qty: "0.76",
      ingredients: [
        line("belly", "Pork belly", "1", "kg"),
        line("salt", "Salt", "30", "g"),
      ],
    };
    estimates.live = {
      ...(estimates.batch as object),
      planned_qty: "1.82",
      batches: "2.4",
    };
    await openAgain(
      productionOrder({
        status: "COMPLETED",
        recipe_id: "recipe-1",
        output_template_name: "Bacon",
        from_ingredients: {
          method: "WEIGHT",
          batches: "4",
          recipe_yield_qty: "0.76",
          ingredients: [
            { template_id: "belly", qty: "2.4", uom_id: "kg" },
            { template_id: "salt", qty: "72", uom_id: "g" },
          ],
        },
      }),
    );

    expect(
      screen.getByRole("heading", {
        name: "Pork belly: how much do you have?",
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("maker-ingredient-qty-belly")).toHaveValue(2.4);
    const salt = screen.getByTestId("maker-weigh-salt");
    expect(salt).toHaveTextContent("72 g");

    // A line is ticked off while weighing, and corrected to what went in.
    const box = within(salt).getByRole("checkbox", { name: "Weighed: Salt" });
    fireEvent.click(box);
    expect(box).toBeChecked();
    fireEvent.click(screen.getByTestId("maker-weigh-amount-salt"));
    fireEvent.change(within(salt).getByRole("spinbutton"), {
      target: { value: "70" },
    });
    expect(screen.getByTestId("maker-weigh-amount-salt")).toHaveTextContent(
      "70 g",
    );
    pickStorage("Warehouse");
    const submit = screen.getByTestId("maker-create-submit-button");
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);

    expect(mocks.startMutate.mock.calls[0][0].from_ingredients).toMatchObject({
      ingredients: [
        { template_id: "belly", qty: "2.4", uom_id: "kg" },
        { template_id: "salt", qty: "70", uom_id: "g" },
      ],
    });
  });

  it("opens a run sized by its output at the quantity it was counted from", async () => {
    // Its rows hold what a part made on the way took, summed with its own:
    // the page opens at the 4 everything was counted from.
    await openAgain(
      productionOrder({
        status: "COMPLETED",
        recipe_id: "recipe-1",
        output_template_name: "Bread",
        planned_qty: "4.000",
        actual_qty: "3.900",
        from_ingredients: null,
        lines: [
          productionOrderLine({
            child_template_id: "flour",
            consumed_qty: "2.8",
          }),
        ],
      }),
    );

    expect(screen.getByTestId("maker-create-qty-input")).toHaveValue(4);
  });
});
