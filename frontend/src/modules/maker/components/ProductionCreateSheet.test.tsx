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
import { ProductionCreateSheet } from "./ProductionCreateSheet";
import { QueryWrapper } from "@/test/queryWrapper";
import { useFormGuardStore } from "@/store/formGuardStore";

const pricingProps = vi.hoisted(() => ({
  current: undefined as Record<string, unknown> | undefined,
}));
const estimates = vi.hoisted(() => ({
  batch: undefined as unknown,
  live: undefined as unknown,
  /** How one batch of the recipe is refused, when it is. */
  batchError: null as unknown,
}));
vi.mock("@/modules/maker/hooks/useEstimate", () => ({
  useRunEstimate: (request: { method?: string } | null) => {
    const error = request && !request.method ? estimates.batchError : null;
    return {
      data: request
        ? request.method
          ? estimates.live
          : estimates.batch
        : undefined,
      isPlaceholderData: false,
      isFetching: false,
      isError: error !== null,
      error,
      refetch: vi.fn(),
    };
  },
  useRecipeYields: () => ({ data: undefined }),
}));

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  madeMutate: vi.fn(),
  addMutate: vi.fn(),
  preview: { data: undefined as unknown, isFetching: false, error: null },
  previewRequests: [] as unknown[],
  offer: {} as Record<string, unknown>,
  places: [] as { id: string; name: string; path?: string }[],
  scope: vi.fn(),
  navigate: vi.fn(),
  settings: { reference_direction: "MARGIN" },
}));

// What the stock picker offers is the server's answer (useLocationOffer); the
// field itself is LocationCombobox, whose own spec drives the search. Here it
// is the plain combobox over the places a spec names, so the sheet's flows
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

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useCreateProductionOrder: () => ({ mutate: mocks.mutate }),
  useRecordMadeProduction: () => ({ mutate: mocks.madeMutate }),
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

// Heavy child sheets are irrelevant for the shortage flows.
vi.mock("./PricingCalculator", () => ({
  PricingCalculator: (props: Record<string, unknown>) => {
    pricingProps.current = props;
    return null;
  },
}));
vi.mock("./ProductionPreviewSheet", () => ({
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

function renderSheet() {
  offer(STORAGES);
  render(
    <QueryWrapper>
      <MemoryRouter>
        <ProductionCreateSheet
          open
          onClose={vi.fn()}
          preselectedProduct={{
            output_template_id: "tpl-bread",
            name: "Bread",
            recipe_id: "recipe-1",
          }}
        />
      </MemoryRouter>
    </QueryWrapper>,
  );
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

/** Switches the sheet to planning a run instead of recording one made. */
function planInstead() {
  fireEvent.click(screen.getByRole("radio", { name: "Planning to make" }));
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

describe("ProductionCreateSheet — shortage strategy flows", () => {
  beforeEach(() => {
    mocks.mutate.mockReset();
    mocks.navigate.mockReset();
    mocks.preview.data = undefined;
  });

  it("WARN: shows the shortage modal, then re-posts with confirm_shortage", () => {
    mocks.mutate.mockImplementation((payload, callbacks) => {
      if (!payload.confirm_shortage) {
        callbacks.onError(shortageWarning);
      } else {
        callbacks.onSuccess({ id: "order-1" });
      }
    });

    renderSheet();
    planInstead();
    typeQuantity("5");
    pickStorage("Warehouse");
    fireEvent.click(screen.getByTestId("maker-create-submit-button"));

    // First attempt: no confirm flag → backend warning → modal shown.
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0][0].confirm_shortage).toBe(false);
    expect(screen.getByText("Some ingredients are short")).toBeInTheDocument();

    // Confirm → re-POST with confirm_shortage=true.
    fireEvent.click(screen.getByRole("button", { name: "Create anyway" }));
    expect(mocks.mutate).toHaveBeenCalledTimes(2);
    expect(mocks.mutate.mock.calls[1][0].confirm_shortage).toBe(true);
    expect(mocks.navigate).toHaveBeenCalledWith("/maker/production/order-1");
  });

  it("BLOCK: shows the danger modal and never creates the order", () => {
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

    renderSheet();
    planInstead();
    typeQuantity("5");
    pickStorage("Warehouse");
    fireEvent.click(screen.getByTestId("maker-create-submit-button"));

    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("Cannot create — ingredients missing"),
    ).toBeInTheDocument();
    // BLOCK offers no "Create anyway" action.
    expect(
      screen.queryByRole("button", { name: "Create anyway" }),
    ).not.toBeInTheDocument();

    // Closing the modal must not retry the create.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});

describe("ProductionCreateSheet — nowhere to put the batch", () => {
  it("keeps the picker on the form and offers to create the first location", () => {
    // The picker stays on the form: the way forward, creating the first location
    // without leaving the sheet, sits under the control, so the footer hint asks
    // for a control that is on the screen.
    offer([]);
    render(
      <QueryWrapper>
        <MemoryRouter>
          <ProductionCreateSheet
            open
            onClose={vi.fn()}
            preselectedProduct={{
              output_template_id: "tpl-bread",
              name: "Bread",
              recipe_id: "recipe-1",
            }}
          />
        </MemoryRouter>
      </QueryWrapper>,
    );

    expect(
      screen.getByRole("combobox", { name: "To location" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create location" }),
    ).toBeInTheDocument();
  });

  it("names the module-data switch when the existing locations are hidden, and still offers to create one", () => {
    // Every location the organization has belongs to a module, so the scoped
    // picker is empty while the flat list is not. The note names the setting
    // that keeps them out and links to it; creating a new location stays the
    // primary way to finish the order.
    offer([], { emptyReason: "module-data-hidden" });
    render(
      <QueryWrapper>
        <MemoryRouter>
          <ProductionCreateSheet
            open
            onClose={vi.fn()}
            preselectedProduct={{
              output_template_id: "tpl-bread",
              name: "Bread",
              recipe_id: "recipe-1",
            }}
          />
        </MemoryRouter>
      </QueryWrapper>,
    );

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

  it("asks for a stock flow's set, so the empty note never blames the switch", () => {
    // Every location the organization has belongs to a module, so the scoped
    // picker is empty while the flat list is not. This flow hides those
    // places with its own purpose — the switch would reveal nothing in this
    // sheet — so the note under the picker names the way out that works:
    // create a location, right here.
    mocks.scope.mockClear();
    offer([]);
    render(
      <QueryWrapper>
        <MemoryRouter>
          <ProductionCreateSheet
            open
            onClose={vi.fn()}
            preselectedProduct={{
              output_template_id: "tpl-bread",
              name: "Bread",
              recipe_id: "recipe-1",
            }}
          />
        </MemoryRouter>
      </QueryWrapper>,
    );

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

describe("ProductionCreateSheet — target location picker", () => {
  beforeEach(() => {
    mocks.mutate.mockReset();
    mocks.navigate.mockReset();
  });

  it("narrows the list by the location path, not just its name", () => {
    mocks.madeMutate.mockImplementation((_payload, callbacks) =>
      callbacks.onSuccess({ id: "order-2" }),
    );

    renderSheet();
    typeQuantity("2");
    pickStorage("Shelf B", "receiving");
    fireEvent.click(screen.getByTestId("maker-create-submit-button"));

    expect(mocks.madeMutate.mock.calls[0][0].output_location_id).toBe("loc-2");
  });

  it("asks for a stock flow's places, so a module's racks are never offered", () => {
    // The walkthrough was offered the equipment module's server racks as the
    // place to put plum butter, with the organization showing module data in
    // its lists. The picker is asked with the stock purpose, which keeps a
    // module's places out whatever the lists mix.
    mocks.scope.mockClear();

    renderSheet();

    expect(mocks.scope).toHaveBeenCalledWith({
      purpose: "stock",
      excludeHeldBack: true,
    });
  });

  it("takes the only warehouse location without asking", () => {
    offer([STORAGES[0]]);
    mocks.madeMutate.mockImplementation((_payload, callbacks) =>
      callbacks.onSuccess({ id: "order-3" }),
    );
    render(
      <QueryWrapper>
        <MemoryRouter>
          <ProductionCreateSheet
            open
            onClose={vi.fn()}
            preselectedProduct={{
              output_template_id: "tpl-bread",
              name: "Bread",
              recipe_id: "recipe-1",
            }}
          />
        </MemoryRouter>
      </QueryWrapper>,
    );
    typeQuantity("2");
    fireEvent.click(screen.getByTestId("maker-create-submit-button"));

    expect(mocks.madeMutate.mock.calls[0][0].output_location_id).toBe("loc-1");
  });
});

describe("ProductionCreateSheet — pricing a run sized by its ingredients", () => {
  it("gives the calculator what went into the run, not only its output", async () => {
    pricingProps.current = undefined;
    offer(STORAGES);
    estimates.batch = {
      recipe_id: "recipe-1",
      method: "WEIGHT",
      batch_yield_qty: "1",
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
    render(
      <QueryWrapper>
        <MemoryRouter>
          <ProductionCreateSheet
            open
            onClose={vi.fn()}
            preselectedProduct={{
              output_template_id: "tpl-bread",
              name: "Bread",
              recipe_id: "recipe-1",
            }}
          />
        </MemoryRouter>
      </QueryWrapper>,
    );

    fireEvent.click(screen.getByRole("radio", { name: "What goes in" }));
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
    render(
      <QueryWrapper>
        <MemoryRouter>
          <ProductionCreateSheet
            open
            onClose={vi.fn()}
            preselectedProduct={{
              output_template_id: "tpl-bread",
              name: "Bread",
              recipe_id: "recipe-1",
            }}
          />
        </MemoryRouter>
      </QueryWrapper>,
    );

    fireEvent.click(screen.getByRole("radio", { name: "What goes in" }));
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
    render(
      <QueryWrapper>
        <MemoryRouter>
          <ProductionCreateSheet
            open
            onClose={vi.fn()}
            preselectedProduct={{
              output_template_id: "tpl-bread",
              name: "Bread",
              recipe_id: "recipe-1",
            }}
          />
        </MemoryRouter>
      </QueryWrapper>,
    );

    fireEvent.click(screen.getByRole("radio", { name: "What goes in" }));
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

describe("ProductionCreateSheet — one action in the footer", () => {
  it("leaves cancel and the create CTA in the footer, tools in the body", () => {
    renderSheet();
    const footer = screen.getByTestId("maker-create-footer");

    expect(
      within(footer).getByTestId("maker-create-submit-button"),
    ).toBeInTheDocument();
    expect(within(footer).getAllByRole("button")).toHaveLength(2);

    // The two inspection tools still exist — just not competing with the CTA.
    expect(
      within(footer).queryByTestId("maker-create-preview-button"),
    ).not.toBeInTheDocument();
    expect(
      within(footer).queryByTestId("maker-create-pricing-button"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId("maker-create-preview-button"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("maker-create-pricing-button"),
    ).toBeInTheDocument();
  });
});

describe("ProductionCreateSheet — remaining preview requirements", () => {
  it("asks for a planned quantity only when a run is being planned", () => {
    renderSheet();
    expect(screen.queryByText(/planned quantity/)).not.toBeInTheDocument();
    planInstead();
    expect(
      screen.getByText(
        "Enter a planned quantity greater than zero to enable preview.",
      ),
    ).toBeInTheDocument();
  });

  it("asks only for the location when the product and quantity are ready", () => {
    renderSheet();
    typeQuantity("1");
    expect(
      screen.getByText("Select a target location to enable preview."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Pick what you are making to see the preview."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        "Enter how much came out, greater than zero, to enable preview.",
      ),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("maker-create-preview-button")).toBeDisabled();
  });

  it("gives one instruction, about what is still missing, beside the form", () => {
    renderSheet();
    const needs = screen.getByTestId("maker-create-needs");

    expect(
      within(needs).getByText("Select a target location to enable preview."),
    ).toBeInTheDocument();
    // The product is picked, so nothing asks for one again.
    expect(screen.queryByText(/^Pick /)).not.toBeInTheDocument();
    expect(screen.getAllByText(/to enable preview\./)).toHaveLength(2);
  });

  it("tracks a missing quantity and location separately as the fields change", () => {
    renderSheet();
    const quantity = screen.getByTestId("maker-create-qty-input");
    fireEvent.change(quantity, { target: { value: "0" } });
    expect(
      screen.getByText(
        "Enter how much came out, greater than zero, to enable preview.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Select a target location to enable preview."),
    ).toBeInTheDocument();
    pickStorage("Warehouse");
    expect(
      screen.queryByText("Select a target location to enable preview."),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Enter how much came out, greater than zero, to enable preview.",
      ),
    ).toBeInTheDocument();
    fireEvent.change(quantity, { target: { value: "2" } });
    expect(screen.queryByText(/to enable preview\./)).not.toBeInTheDocument();
    expect(screen.getByTestId("maker-create-preview-button")).toBeEnabled();
    fireEvent.change(quantity, { target: { value: "" } });
    expect(
      screen.getByText(
        "Enter how much came out, greater than zero, to enable preview.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId("maker-create-preview-button")).toBeDisabled();
  });

  it("asks only for the product after the selected product is cleared", () => {
    renderSheet();
    typeQuantity("1");
    pickStorage("Warehouse");
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(
      screen.getByText("Pick what you are making to see the preview."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Select a target location to enable preview."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        "Enter how much came out, greater than zero, to enable preview.",
      ),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("maker-create-preview-button")).toBeDisabled();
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

describe("ProductionCreateSheet — already made, in one step", () => {
  beforeEach(() => {
    mocks.mutate.mockReset();
    mocks.madeMutate.mockReset();
    mocks.addMutate.mockReset();
    mocks.navigate.mockReset();
    mocks.previewRequests.length = 0;
    mocks.preview.data = PLUM_PREVIEW;
  });

  it("plans only, with no choice of mode, for an account without items:write", () => {
    // Recording a run already made posts stock: POST /orders/made asks for
    // items:write, so the sheet does not open in that mode for anyone else.
    writeAccess.items = false;
    renderSheet();
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(screen.queryByText("Save as made")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save as made" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("radiogroup", { name: "What are you recording?" }),
    ).not.toBeInTheDocument();
  });

  it("records the run as made by default, in the product's unit", () => {
    mocks.madeMutate.mockImplementation((_payload, callbacks) =>
      callbacks.onSuccess({ id: "order-9" }),
    );
    renderSheet();
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(screen.getByText("kg")).toBeInTheDocument();
    expect(
      screen.getByText(
        "One batch of the recipe makes 1 kg. Enter what came out, not the number of batches.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save as made" }));

    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(mocks.madeMutate).toHaveBeenCalledTimes(1);
    const payload = mocks.madeMutate.mock.calls[0][0];
    expect(payload.planned_qty).toBe("20");
    expect(payload.recipe_id).toBe("recipe-1");
    expect(payload).not.toHaveProperty("production_date");
    expect(mocks.navigate).toHaveBeenCalledWith("/maker/production/order-9");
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
    renderSheet();
    typeQuantity("20");
    pickStorage("Warehouse");

    const sugar = (await screen.findByTestId(
      "maker-used-tpl-sugar",
    )) as HTMLInputElement;
    expect(sugar.value).toBe("9");
    fireEvent.change(sugar, { target: { value: "8.5" } });

    // The list and the cost the form shows are the server's answer to the
    // run with these amounts, not the recipe's answer without them.
    await waitFor(() =>
      expect(mocks.previewRequests.at(-1)).toMatchObject({
        used: [{ template_id: "tpl-sugar", qty: "8.5000" }],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save as made" }));

    expect(mocks.madeMutate.mock.calls[0][0].used).toEqual([
      { template_id: "tpl-sugar", qty: "8.5000" },
    ]);
  });

  it("writes the unit as the interface language does, with one full stop after the batch", () => {
    mocks.preview.data = { ...PLUM_PREVIEW, planned_uom_symbol: "pcs" };
    renderSheet();
    typeQuantity("20");
    pickStorage("Warehouse");

    // The unit's abbreviation ends in a full stop of its own; the hint's
    // sentence must not add a second one after it.
    expect(
      screen.getByText(
        "One batch of the recipe makes 1 pcs. Enter what came out, not the number of batches.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("pcs.")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("maker-create-needs")).getByText(
        "Costs you 7.95 zł per pcs. · 159.00 zł in total",
      ),
    ).toBeInTheDocument();
  });

  it("says no batch size from an answer about another product", () => {
    // Switching the product keeps the last answer on screen until the new
    // one lands, and a product with no recipe never gets one: its batch is
    // not the size of the recipe the sheet was opened from.
    mocks.preview.data = { ...PLUM_PREVIEW, output_template_id: "tpl-bacon" };
    renderSheet();
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(
      screen.queryByText(/One batch of the recipe makes/),
    ).not.toBeInTheDocument();
  });

  it("keeps a gram-priced batch's cost per unit below a grosz", () => {
    // The preview's per-unit cost is the run's: 0.007 a gram, not 0.01.
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      planned_uom_symbol: "g",
      total_cost: "0.14",
      unit_cost: "0.0070",
      reference_price: null,
      result_per_unit: null,
    };
    renderSheet();
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(
      within(screen.getByTestId("maker-create-needs")).getByText(
        "Costs you 0.007 zł per g · 0.14 zł in total",
      ),
    ).toBeInTheDocument();
  });

  it("shows the unit cost at two places, not six decimals", () => {
    // 0.932021 a piece is money: the preview said "0.932021 zł za szt.".
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      planned_uom_symbol: "pcs",
      total_cost: "11.18",
      unit_cost: "0.932021",
      reference_price: null,
      result_per_unit: null,
    };
    renderSheet();
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(
      within(screen.getByTestId("maker-create-needs")).getByText(
        "Costs you 0.93 zł per pcs. · 11.18 zł in total",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/0[.,]932021/)).not.toBeInTheDocument();
  });

  it("reads the run's total from the batch cost, not the rounded rate", () => {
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
    renderSheet();
    typeQuantity("675");
    pickStorage("Warehouse");

    expect(
      within(screen.getByTestId("maker-create-needs")).getByText(
        "Costs you 0.0018 zł per g · 1.19 zł in total",
      ),
    ).toBeInTheDocument();
  });

  it("asks before a navigation throws away what was typed", () => {
    renderSheet();
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();

    typeQuantity("20");

    expect(useFormGuardStore.getState().dirtyForm).toBe("The batch");
  });

  it("sends the batch named for the output, and none when the field is left empty", () => {
    renderSheet();
    typeQuantity("20");
    pickStorage("Warehouse");
    fireEvent.click(screen.getByRole("button", { name: "Save as made" }));
    expect(mocks.madeMutate.mock.calls[0][0].output_lot_name).toBeNull();

    fireEvent.change(screen.getByLabelText("Batch of the output (optional)"), {
      target: { value: "  B-01 " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save as made" }));

    expect(mocks.madeMutate.mock.calls[1][0].output_lot_name).toBe("B-01");
  });

  it("dates the batch today plus the shelf life, and never asks a home for a batch code", () => {
    activeProfile.seed_profile = "food_home";
    mocks.preview.data = { ...PLUM_PREVIEW, shelf_life_days: 10 };
    try {
      renderSheet();
      typeQuantity("20");
      pickStorage("Warehouse");

      expect(
        screen.queryByLabelText("Batch of the output (optional)"),
      ).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Save as made" }));

      const payload = mocks.madeMutate.mock.calls[0][0];
      expect(payload.best_before).toBe(keepsUntil(10, todayIso()));
      expect(payload.output_lot_name).toBeNull();
    } finally {
      activeProfile.seed_profile = "clean_core";
    }
  });

  it("shows need, have and short before saving, and says the shortfall gets counted", () => {
    renderSheet();
    typeQuantity("20");
    pickStorage("Warehouse");
    const needs = screen.getByTestId("maker-create-needs");

    expect(within(needs).getByText("Comes off stock")).toBeInTheDocument();
    expect(
      within(needs).getByText("18 kg in stock, 4 kg short"),
    ).toBeInTheDocument();
    expect(within(needs).getByText("25 kg in stock")).toBeInTheDocument();
    expect(
      within(needs).getByText("Costs you 7.95 zł per kg · 159.00 zł in total"),
    ).toBeInTheDocument();
    expect(
      within(needs).getByText(
        "You sell at 18.00 zł, which leaves 10.05 zł on each kg you make.",
      ),
    ).toBeInTheDocument();
    expect(within(needs).getByText(/put up for a count/)).toBeInTheDocument();
    expect(
      within(needs).queryByTestId("maker-create-add-shortfall"),
    ).not.toBeInTheDocument();
  });

  it("keeps a gram product's result per unit below a grosz", () => {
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
    renderSheet();
    typeQuantity("675");
    pickStorage("Warehouse");
    const needs = screen.getByTestId("maker-create-needs");

    expect(
      within(needs).getByText(
        "You sell at 0.01 zł, which leaves 0.0093 zł on each g you make.",
      ),
    ).toBeInTheDocument();
  });

  it("keeps a reference price below one złoty at its typed rate", () => {
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      planned_qty: "675",
      planned_uom_symbol: "g",
      total_cost: "0.47",
      unit_cost: "0.0007",
      reference_price: "0.125",
      result_per_unit: "0.1243",
    };
    renderSheet();
    typeQuantity("675");
    pickStorage("Warehouse");
    const needs = screen.getByTestId("maker-create-needs");

    expect(
      within(needs).getByText(
        "You sell at 0.125 zł, which leaves 0.1243 zł on each g you make.",
      ),
    ).toBeInTheDocument();
  });

  it("works the margin out from the price and cost the sentence prints", () => {
    // 0.125 zł against a cost printed as 0.93 zł: the loss is 0.805, not the
    // 0.8092 the server's unrounded cost gave.
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      total_cost: "11.18",
      unit_cost: "0.930983",
      reference_price: "0.125",
      result_per_unit: "-0.8092",
    };
    renderSheet();
    typeQuantity("20");
    pickStorage("Warehouse");
    const needs = screen.getByTestId("maker-create-needs");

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

  it("shows a reference price below a grosz in the margin sentence", () => {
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
    renderSheet();
    typeQuantity("675");
    pickStorage("Warehouse");
    const needs = screen.getByTestId("maker-create-needs");

    expect(
      within(needs).getByText(
        "You sell at 0.001 zł, which leaves 0.0003 zł on each g you make.",
      ),
    ).toBeInTheDocument();
  });

  it("calls the reference price the shop's when the result is savings", () => {
    // The reference price is the shop price for a savings organization; the
    // sentence said "You sell at 18.00 zł" to someone who sells nothing.
    mocks.settings = { reference_direction: "SAVINGS" };
    try {
      renderSheet();
      typeQuantity("20");
      pickStorage("Warehouse");
      const needs = screen.getByTestId("maker-create-needs");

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

  it("heads the total, not a per-kilogram cost, while an ingredient has no price", () => {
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
    renderSheet();
    typeQuantity("20");
    pickStorage("Warehouse");

    const needs = screen.getByTestId("maker-create-needs");
    // A per-kilogram figure from salt alone is read as the meat's cost and a
    // margin is set against it; the preview states the partial total and
    // names the meat to price instead.
    expect(within(needs).queryByText(/per kg/i)).not.toBeInTheDocument();
    expect(within(needs).queryByText(/Costs you/i)).not.toBeInTheDocument();
    expect(within(needs).getByText(/Total cost:/)).toHaveTextContent(/0\.25/);
    expect(within(needs).getByText("No price yet: Beef")).toBeInTheDocument();
  });

  it("plans the run for a day and offers the shortfall to the shopping list", () => {
    mocks.mutate.mockImplementation((_payload, callbacks) =>
      callbacks.onSuccess({ id: "order-10" }),
    );
    renderSheet();
    planInstead();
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

    fireEvent.click(screen.getByRole("button", { name: "Plan the batch" }));
    expect(mocks.madeMutate).not.toHaveBeenCalled();
    expect(mocks.mutate.mock.calls[0][0].production_date).toMatch(
      /^\d{4}-\d{2}-\d{2}$/,
    );
  });

  it("offers the shortfall at the quantity the list will receive", () => {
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
    renderSheet();
    planInstead();
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(
      screen.getByRole("button", {
        name: "Add 2 pcs. of Damson Plums to the shopping list",
      }),
    ).toBeInTheDocument();
  });

  it("says when nothing is short", () => {
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      has_shortage: false,
      ingredients: [PLUM_PREVIEW.ingredients[1]],
    };
    renderSheet();
    typeQuantity("20");
    pickStorage("Warehouse");

    expect(screen.getByText("Everything is in stock.")).toBeInTheDocument();
  });

  it("asks before recording a run from ingredients far above what they can give", async () => {
    estimates.batch = BELLY_ESTIMATE;
    estimates.live = BELLY_ESTIMATE;
    mocks.madeMutate.mockImplementation((_payload, callbacks) =>
      callbacks.onSuccess({ id: "order-9" }),
    );
    try {
      renderSheet();
      fireEvent.click(screen.getByRole("radio", { name: "What goes in" }));
      await screen.findByLabelText("Pork belly");
      typeQuantity("800");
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

describe("ProductionCreateSheet — nothing to make it from", () => {
  // The button must not offer what the server refuses: a product with no
  // BOM is refused in both modes (no recipe to plan from), a BOM that lists
  // no ingredients only when saved as made — the run would put output on
  // the shelf against zero consumption. A planned draft of it is accepted;
  // its completion refuses until ingredients are added.
  beforeEach(() => {
    mocks.mutate.mockReset();
    mocks.madeMutate.mockReset();
  });

  it("does not offer Save as made for a product with no BOM, and says why", () => {
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      recipe_state: "no_recipe",
      recipe_id: null,
      ingredients: [],
    };
    renderSheet();
    typeQuantity("1");
    pickStorage("Warehouse");

    const save = screen.getByRole("button", { name: "Save as made" });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription("Add a recipe first");
    planInstead();
    expect(
      screen.getByRole("button", { name: "Plan the batch" }),
    ).toBeDisabled();
  });

  it("does not open the sale price calculator for a product with no BOM", () => {
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      recipe_state: "no_recipe",
      recipe_id: null,
      ingredients: [],
    };
    renderSheet();
    typeQuantity("1");
    pickStorage("Warehouse");

    // The needs panel says why and leads to the recipe; a calculator that can
    // only answer "no recipe" is not a second door onto the same nothing.
    expect(screen.getByTestId("maker-create-pricing-button")).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(/no recipe/i);
  });

  describe("before a place and an amount are given", () => {
    afterEach(() => {
      estimates.batchError = null;
    });

    it("knows the product has no recipe from its first batch being refused", () => {
      // The run's preview needs a place and an amount; one batch of the
      // recipe is asked for as soon as the product is chosen, and its
      // refusal is the same answer, earlier.
      mocks.preview.data = undefined;
      estimates.batchError = refusal("PRODUCTION_NO_RECIPE", "No recipe.");
      renderSheet();

      expect(screen.getByTestId("maker-create-pricing-button")).toBeDisabled();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "“Bread” has no recipe yet",
      );
      // Asking for a place and an amount would lead nowhere.
      expect(
        screen.queryByText("Select a target location to enable preview."),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Save as made" }),
      ).toHaveAccessibleDescription("Add a recipe first");
    });

    it("says the missing recipe once when the run is sized by its ingredients", () => {
      mocks.preview.data = undefined;
      estimates.batchError = refusal("PRODUCTION_NO_RECIPE", "No recipe.");
      renderSheet();
      fireEvent.click(screen.getByRole("radio", { name: "What goes in" }));

      expect(screen.getAllByRole("alert")).toHaveLength(1);
    });

    it("keeps the calculator offered when the batch fails for another reason", () => {
      // A dropped connection says nothing about the recipe.
      mocks.preview.data = undefined;
      estimates.batchError = new Error("Network Error");
      renderSheet();

      expect(screen.getByTestId("maker-create-pricing-button")).toBeEnabled();
    });
  });

  it("does not offer Save as made for a BOM that lists no ingredients, and says why", () => {
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      recipe_state: "empty",
      ingredients: [],
      has_shortage: false,
    };
    renderSheet();
    typeQuantity("1");
    pickStorage("Warehouse");

    const save = screen.getByRole("button", { name: "Save as made" });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(
      "Add ingredients to the recipe first",
    );
    fireEvent.click(save);
    expect(mocks.madeMutate).not.toHaveBeenCalled();
  });

  it("still plans a run on a BOM with no ingredients yet", () => {
    mocks.preview.data = {
      ...PLUM_PREVIEW,
      recipe_state: "empty",
      ingredients: [],
      has_shortage: false,
    };
    renderSheet();
    planInstead();
    typeQuantity("1");
    pickStorage("Warehouse");

    const plan = screen.getByRole("button", { name: "Plan the batch" });
    expect(plan).toBeEnabled();
    expect(plan).not.toHaveAccessibleDescription();
  });
});
