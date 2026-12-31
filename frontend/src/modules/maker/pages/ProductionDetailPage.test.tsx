import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, render, screen, fireEvent, within } from "@testing-library/react";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import {
  AxiosError,
  AxiosHeaders,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from "axios";
import ProductionDetailPage from "./ProductionDetailPage";
import type { ProductionOrder } from "@/modules/maker/types/maker";
import { signInWith } from "@/test/auth";
import { todayIso } from "@/utils/formatters";
import { keepsUntil } from "@/module-sdk";
import {
  moduleRegistry,
  slotComponent,
  type SlotDataMap,
} from "@/lib/moduleRegistry";

const updateMutate = vi.fn();
const duplicateMutate = vi.fn();
const completeMutate = vi.fn();
const startMutate = vi.fn();
const reverseMutate = vi.fn();

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { mockPhoneViewport, mockResizableViewport } from "@/test/viewport";
import { withLanguage } from "@/test/mocks/i18n";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { server } from "@/test/mocks/server";

const draftOrder: ProductionOrder = {
  id: "ord-1",
  organization_id: "org-1",
  output_template_id: "tpl-1",
  output_template_name: "Jar",
  recipe_id: null,
  number: null,
  planned_qty: "5",
  planned_is_estimate: false,
  actual_qty: null,
  overproduced: false,
  scrap_qty: null,
  output_location_id: "loc-1",
  status: "DRAFT",
  total_cost: null,
  production_date: null,
  notes: "",
  created_by: null,
  completed_by: null,
  created_at: "2026-01-01T00:00:00Z",
  completed_at: null,
  cancel_reason: null,
  produced_item_id: null,
  produced_item_name: null,
  unit_cost_snapshot: null,
  reference_price_snapshot: null,
  result_per_unit: null,
  result_per_batch: null,
  lines: [],
  uncosted_ingredients: 0,
  good_batch: false,
};

// Ordering what is missing has its own tests; here it is only a button.
vi.mock("@/modules/maker/components/OrderMissingButton", () => ({
  OrderMissingButton: () => null,
}));

let currentOrder: ProductionOrder = draftOrder;
const stockMovesRead = vi.hoisted(() => ({ failed: false, refetch: vi.fn() }));

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useProductionOrder: () => ({ data: currentOrder, isLoading: false }),
  useOrderStockMoves: () => ({
    data: stockMovesRead.failed ? undefined : [],
    isError: stockMovesRead.failed,
    refetch: stockMovesRead.refetch,
  }),
  useUpdateProductionOrder: () => ({
    mutate: updateMutate,
    mutateAsync: updateMutate,
    isPending: false,
  }),
  useProductionOrders: () => ({ data: undefined }),
  useProductionPreview: () => ({
    data: undefined,
    error: null,
    isFetching: false,
    refetch: vi.fn(),
  }),
  useCreateProductionOrder: () => ({ mutate: vi.fn(), isPending: false }),
  useRecordMadeProduction: () => ({ mutate: vi.fn(), isPending: false }),
  useStartNewProduction: () => ({ mutate: vi.fn(), isPending: false }),
  useCompleteProduction: () => ({
    mutateAsync: completeMutate,
    isPending: false,
  }),
  useCancelProduction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useStartProduction: () => ({
    mutate: vi.fn(),
    mutateAsync: startMutate,
    isPending: false,
  }),
  useFinishProduction: () => ({ mutate: vi.fn(), isPending: false }),
  useAddPortion: () => ({ mutate: vi.fn(), isPending: false }),
  useTickStep: () => ({ mutate: vi.fn(), isPending: false }),
  useReverseProduction: () => ({
    mutateAsync: reverseMutate,
    isPending: false,
  }),
  useDuplicateProductionOrder: () => ({
    mutate: duplicateMutate,
    isPending: false,
  }),
}));

let currentRecipe: { lines: unknown[] } | undefined = undefined;

// The page reads the order's recipe to know whether the run would consume
// anything; `useModuleQuery` underneath wants a ModulesProvider this test has
// no use for.
vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useMakerSettings: () => ({ data: { reference_direction: "SAVINGS" } }),
  useMakerRecipe: () => ({ data: currentRecipe }),
}));

let currentPlanned: { entries: Array<Record<string, unknown>> } | undefined =
  undefined;

vi.mock("@/modules/maker/hooks/useCostBreakdown", () => ({
  useCostBreakdown: () => ({ data: currentPlanned }),
}));

// The slots a module fills are drawn for the modules that are switched on.
const modulesOn = vi.hoisted(() => ({ list: [] as string[] }));
vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useModules: () => ({
    isModuleEnabled: () => false,
    enabledModules: modulesOn.list,
    isLoading: false,
  }),
}));

// A run is acted on by an account that may write; the cases about an account
// that may not sign in as one themselves.
beforeEach(() => {
  signInWith(["maker:read", "maker:write", "items:write"]);
  completeMutate.mockResolvedValue({});
  reverseMutate.mockResolvedValue({});
});

/** Stands where a product's own page does, naming the product asked for. */
function ItemPageProbe() {
  return <div data-testid="item-page">{useParams().id}</div>;
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/maker/production/ord-1"]}>
          <Routes>
            <Route
              path="/maker/production/:orderId"
              element={<ProductionDetailPage />}
            />
            <Route path="/inventory/items/:id" element={<ItemPageProbe />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </PageHeaderContext.Provider>,
  );
}

/** The header as the shell draws it, actions and all. */
function PageWithHeader() {
  const [data, setHeader] = useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader }}>
      {data.actions}
      <ProductionDetailPage />
    </PageHeaderContext.Provider>
  );
}

function renderWithHeaderActions() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/maker/production/ord-1"]}>
        <Routes>
          <Route
            path="/maker/production/:orderId"
            element={<PageWithHeader />}
          />
          <Route path="/inventory/items/:id" element={<ItemPageProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** Opens the three dots of the header. */
function openDots() {
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
}

/** What came out, typed into the closing dialog: it is never taken from the plan. */
function typeWhatCameOut(qty: string) {
  fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
    target: { value: qty },
  });
}

describe("ProductionDetailPage — the manager's cancel", () => {
  it("shows the account that runs the floor a Cancel it cannot press, and why", () => {
    // Taking a run back is the manager's call, the same split the documents
    // module draws: the person at the goods executes, only the manager
    // cancels. The button stays visible to every member, disabled, with the
    // reason beside it, so nobody is left wondering why it is missing.
    currentOrder = draftOrder;
    signInWith(["maker:read", "maker:write", "items:write"]);
    renderWithHeaderActions();
    expect(
      screen.getByTestId("maker-detail-complete-button"),
    ).toBeInTheDocument();
    const cancel = screen.getByTestId("maker-detail-cancel-button");
    expect(cancel).toBeDisabled();
    // Written on the page and tied to the button, not left to a tooltip.
    expect(cancel).toHaveAccessibleDescription(
      /ask someone who can manage production/i,
    );
    expect(
      screen.getByText(/ask someone who can manage production/i),
    ).toBeVisible();
  });

  it("offers Cancel to an account holding maker:manage", () => {
    currentOrder = draftOrder;
    signInWith(["maker:read", "maker:write", "maker:manage", "items:write"]);
    renderWithHeaderActions();
    expect(screen.getByTestId("maker-detail-cancel-button")).toBeEnabled();
  });
});

describe("ProductionDetailPage — the cancel question", () => {
  it("pairs 'Yes, cancel batch' with a dismiss that does not read Cancel", () => {
    currentOrder = draftOrder;
    signInWith(["maker:read", "maker:write", "maker:manage", "items:write"]);
    renderWithHeaderActions();
    fireEvent.click(screen.getByTestId("maker-detail-cancel-button"));

    const dialog = screen.getByRole("alertdialog");
    expect(
      within(dialog).getByRole("button", { name: "Yes, cancel batch" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Keep batch" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: "Cancel" }),
    ).not.toBeInTheDocument();
  });
});

describe("ProductionDetailPage — the refusal says which shortage happened", () => {
  const shortageError = (
    shortAtCreate: boolean,
    entry: Record<string, unknown> = {},
  ) => {
    const response: AxiosResponse = {
      data: {
        detail: {
          error: "insufficient_stock",
          short_at_create: shortAtCreate,
          shortages: [
            {
              child_template_id: "tpl-wax",
              child_template_name: "Soy wax",
              needed: "200",
              available: "6",
              shortage: "194",
              uom_symbol: "kg",
              convertible: true,
              available_uom_symbol: "kg",
              ...entry,
            },
          ],
        },
      },
      status: 422,
      statusText: "Unprocessable Entity",
      headers: new AxiosHeaders(),
      config: {} as InternalAxiosRequestConfig,
    };
    return new AxiosError(
      "Request failed with status code 422",
      AxiosError.ERR_BAD_REQUEST,
      undefined,
      undefined,
      response,
    );
  };

  it("says the run was never enough when it was born over stock", async () => {
    // An order for 1000 candles against stock for 30 was never satisfiable —
    // "ran out since the batch was planned" sent the reader looking for a
    // theft of wax that never happened.
    currentOrder = draftOrder;
    completeMutate.mockRejectedValueOnce(shortageError(true));
    renderPage();
    fireEvent.click(screen.getByTestId("maker-detail-complete-button"));
    typeWhatCameOut("5");
    const confirmButtons = screen.getAllByRole("button", {
      name: "Finish batch",
    });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    expect(
      await screen.findByText(/never enough for this batch/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/ran out since the batch was planned/i),
    ).not.toBeInTheDocument();
  });

  it("keeps the ran-out sentence for a run that was satisfiable at birth", async () => {
    currentOrder = draftOrder;
    completeMutate.mockRejectedValueOnce(shortageError(false));
    renderPage();
    fireEvent.click(screen.getByTestId("maker-detail-complete-button"));
    typeWhatCameOut("5");
    const confirmButtons = screen.getAllByRole("button", {
      name: "Finish batch",
    });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    expect(
      await screen.findByText(/ran out since the batch was planned/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/never enough for this batch/i),
    ).not.toBeInTheDocument();
  });

  it("starts a plan allowing a shortage, and names a unit it cannot count", async () => {
    // What is short is taken as far as the records go; only a line whose unit
    // cannot be compared with its stock still refuses.
    currentOrder = draftOrder;
    startMutate.mockClear();
    startMutate.mockRejectedValueOnce(
      shortageError(true, { shortage: null, convertible: false }),
    );
    renderPage();
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-detail-start-button"));
    });

    expect(startMutate).toHaveBeenCalledWith({
      orderId: "ord-1",
      data: expect.objectContaining({
        started_on: todayIso(),
        allow_shortfall: true,
      }),
    });
    expect(
      await screen.findByText("Cannot continue — a unit does not match"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/cannot finish/i)).not.toBeInTheDocument();
  });

  it("names the refused step as its button does, and says why", async () => {
    // "Already made" takes a batch over the same shortage, so a refused
    // finish has to say what makes it different.
    currentOrder = draftOrder;
    completeMutate.mockRejectedValueOnce(shortageError(false));
    renderPage();
    fireEvent.click(screen.getByTestId("maker-detail-complete-button"));
    typeWhatCameOut("5");
    const confirmButtons = screen.getAllByRole("button", {
      name: "Finish batch",
    });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    expect(
      await screen.findByText("Cannot finish the batch — not enough stock"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Only “Already made” saves a batch without it/),
    ).toBeInTheDocument();
  });
});

describe("ProductionDetailPage — what a closed run's total holds", () => {
  const line = {
    id: "line-1",
    production_order_id: "ord-1",
    child_template_id: "tpl-2",
    child_template_name: "Sugar",
    consumed_qty: "2",
    unit: "kg",
    unit_cost_snapshot: "3.00",
    cost_source: "fifo",
    source_location_id: null,
    shortfall_qty: null,
  };
  function closed(total: string) {
    currentOrder = {
      ...draftOrder,
      status: "COMPLETED",
      actual_qty: "5",
      total_cost: total,
      lines: [line],
    };
    renderPage();
  }

  it("lists labour and fixed costs, so the lines add up to the total", () => {
    closed("10.50");

    const row = screen.getByTestId("maker-other-costs-row");
    expect(row).toHaveTextContent("Labour and fixed costs");
    expect(row).toHaveTextContent("4.50");
  });

  it("adds no row when the ingredients are the whole total", () => {
    closed("6.00");

    expect(screen.queryByTestId("maker-other-costs-row")).toBeNull();
  });
});

describe("ProductionDetailPage — the stock moves did not load", () => {
  afterEach(() => {
    stockMovesRead.failed = false;
  });

  it("says so, with a retry, instead of leaving out the table without a word", () => {
    currentOrder = { ...draftOrder, status: "IN_PROGRESS" };
    stockMovesRead.failed = true;
    signInWith(["maker:read", "maker:write", "items:write"]);
    renderPage();

    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(stockMovesRead.refetch).toHaveBeenCalledTimes(1);
  });
});

describe("ProductionDetailPage — an account that may only read", () => {
  const ACTIONS = [
    "maker-detail-plan-button",
    "maker-detail-start-button",
    "maker-detail-complete-button",
    "maker-detail-duplicate-button",
    "maker-detail-cancel-button",
  ];

  it("offers a draft none of its actions and says why", () => {
    currentOrder = draftOrder;
    signInWith(["maker:read"]);
    renderPage();
    for (const id of ACTIONS) {
      expect(screen.queryByTestId(id)).not.toBeInTheDocument();
    }
    expect(
      screen.getByText(/you can view this, not change it/i),
    ).toBeInTheDocument();
  });

  it("offers a completed run no Duplicate and no Undo", () => {
    currentOrder = { ...draftOrder, status: "COMPLETED" };
    signInWith(["maker:read"]);
    renderWithHeaderActions();
    openDots();
    expect(screen.getByTestId("maker-detail-stock-moves")).toBeInTheDocument();
    expect(screen.queryByTestId("maker-detail-make-again")).toBeNull();
    expect(
      screen.queryByTestId("maker-detail-duplicate-button"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-detail-reverse-button"),
    ).not.toBeInTheDocument();
  });
});

describe("ProductionDetailPage — an account that may write the module but not stock", () => {
  // Start, Complete, Finish, a portion, Undo and Cancel of a run in progress
  // post stock; their endpoints ask for items:write beside the module's key.
  beforeEach(() => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
  });

  it("offers a draft its plan and Duplicate but not Start or Complete", () => {
    currentOrder = draftOrder;
    renderWithHeaderActions();
    expect(screen.getByTestId("maker-detail-plan-button")).toBeInTheDocument();
    openDots();
    expect(
      screen.getByTestId("maker-detail-duplicate-button"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-detail-start-button"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-detail-complete-button"),
    ).not.toBeInTheDocument();
  });

  it("offers a run in progress no Finish, no portion form and no Cancel", () => {
    currentOrder = { ...draftOrder, status: "IN_PROGRESS" };
    renderPage();
    expect(
      screen.queryByTestId("maker-detail-finish-button"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-detail-cancel-button"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-portion-add-button"),
    ).not.toBeInTheDocument();
  });

  it("offers a completed run no Undo", () => {
    currentOrder = { ...draftOrder, status: "COMPLETED" };
    renderWithHeaderActions();
    openDots();
    expect(
      screen.getByTestId("maker-detail-duplicate-button"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-detail-reverse-button"),
    ).not.toBeInTheDocument();
  });
});

describe("ProductionDetailPage — changing a plan, and duplicating", () => {
  it("saves a plan changed on its own page", async () => {
    currentOrder = { ...draftOrder, production_date: "2999-01-05" };
    updateMutate.mockClear();
    updateMutate.mockResolvedValue({});
    renderPage();
    // Saved as it stands, there is nothing to save.
    expect(screen.getByTestId("maker-detail-plan-button")).toBeDisabled();

    fireEvent.change(screen.getByTestId("maker-create-qty-input"), {
      target: { value: "7" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-detail-plan-button"));
    });

    expect(updateMutate).toHaveBeenCalledWith({
      orderId: "ord-1",
      data: {
        planned_qty: "7",
        production_date: "2999-01-05",
        notes: null,
      },
    });
  });

  it("says why a changed plan was not saved", async () => {
    currentOrder = { ...draftOrder, production_date: "2999-01-05" };
    updateMutate.mockRejectedValueOnce(new Error("offline"));
    renderPage();

    fireEvent.change(screen.getByTestId("maker-create-qty-input"), {
      target: { value: "7" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-detail-plan-button"));
    });

    expect(toast.error).toHaveBeenCalled();
  });

  it("saves what was changed before it starts the plan", async () => {
    currentOrder = draftOrder;
    updateMutate.mockClear();
    updateMutate.mockResolvedValue({});
    startMutate.mockClear();
    startMutate.mockResolvedValue({});
    renderPage();

    fireEvent.change(screen.getByTestId("maker-create-qty-input"), {
      target: { value: "7" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-detail-start-button"));
    });

    expect(updateMutate).toHaveBeenCalledWith({
      orderId: "ord-1",
      data: { planned_qty: "7", notes: null },
    });
    expect(updateMutate.mock.invocationCallOrder[0]).toBeLessThan(
      startMutate.mock.invocationCallOrder[0]!,
    );
  });

  it("keeps Duplicate for a finished run", () => {
    currentOrder = { ...draftOrder, status: "COMPLETED" };
    renderWithHeaderActions();
    openDots();
    expect(
      screen.getByTestId("maker-detail-duplicate-button"),
    ).toBeInTheDocument();
  });

  it("calls duplicate mutation with the order id", () => {
    currentOrder = draftOrder;
    renderWithHeaderActions();
    openDots();
    fireEvent.click(screen.getByTestId("maker-detail-duplicate-button"));
    expect(duplicateMutate).toHaveBeenCalledWith(
      "ord-1",
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
  });

  it("keeps the day a closed run was planned for beside the day it was made", () => {
    currentOrder = {
      ...draftOrder,
      status: "COMPLETED",
      production_date: "2020-01-02",
      planned_for: "2020-01-05",
      started_on: "2020-01-02",
    };
    renderPage();

    expect(screen.getByTestId("maker-timeline-start")).toHaveTextContent(
      /Planned for: .*2020/,
    );
  });

  it("completes a run planned for a later day on today, not on the plan", () => {
    // The dialog opens on the day the goods are made — today — whatever day
    // the run was planned for, and sends it.
    currentOrder = { ...draftOrder, production_date: "2999-01-05" };
    renderPage();

    fireEvent.click(screen.getByTestId("maker-detail-complete-button"));
    typeWhatCameOut("5");
    const confirmButtons = screen.getAllByRole("button", {
      name: "Finish batch",
    });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    expect(completeMutate).toHaveBeenCalledWith({
      orderId: "ord-1",
      data: { actual_qty: "5", made_on: todayIso() },
    });
  });

  it("keeps the dialog open with the backend's message when completing fails", async () => {
    currentOrder = draftOrder;
    const response: AxiosResponse = {
      data: { detail: "Overproduction is disabled in settings" },
      status: 400,
      statusText: "Bad Request",
      headers: new AxiosHeaders(),
      config: {} as InternalAxiosRequestConfig,
    };
    completeMutate.mockRejectedValueOnce(
      new AxiosError(
        "Request failed with status code 400",
        AxiosError.ERR_BAD_REQUEST,
        undefined,
        undefined,
        response,
      ),
    );
    renderPage();

    fireEvent.click(screen.getByTestId("maker-detail-complete-button"));
    fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
      target: { value: "6" },
    });
    const confirmButtons = screen.getAllByRole("button", {
      name: "Finish batch",
    });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    expect(completeMutate).toHaveBeenCalledWith({
      orderId: "ord-1",
      data: { actual_qty: "6", made_on: todayIso() },
    });
    // The refusal stands inside the dialog, beside what was typed.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Overproduction is disabled in settings",
    );
    expect(screen.getByTestId("maker-complete-actual-qty-input")).toHaveValue(
      "6",
    );
  });
});

describe("ProductionDetailPage header identity", () => {
  it("shows a shortened order id with the full value in the tooltip", () => {
    currentOrder = {
      ...draftOrder,
      id: "0756afd7-f267-4522-a07d-050be0e2a71a",
    };
    renderPage();

    const idChip = screen.getByTitle("0756afd7-f267-4522-a07d-050be0e2a71a");
    expect(idChip).toHaveTextContent("0756afd7");
    expect(idChip).not.toHaveTextContent("050be0e2a71a");
  });

  it("does not repeat the product name below the shell header", () => {
    currentOrder = draftOrder;
    renderPage();

    // The shell renders the title; the page body must not print it again.
    expect(screen.queryByText("Jar")).not.toBeInTheDocument();
  });

  it("says the formula is empty before the irreversible step, not after", () => {
    // The 422 is answered before the irreversible step: the preview names the
    // empty formula, and the confirmation is never the first place it appears.
    currentOrder = { ...draftOrder, recipe_id: "rec-1" };
    currentRecipe = { lines: [] };
    renderPage();

    fireEvent.click(screen.getByTestId("maker-detail-complete-button"));

    expect(screen.getByRole("alert")).toHaveTextContent(/no ingredients/i);
    const confirmButtons = screen.getAllByRole("button", {
      name: "Finish batch",
    });
    expect(confirmButtons[confirmButtons.length - 1]).toBeDisabled();
    currentRecipe = undefined;
  });

  it("shows a draft what the run will take instead of an empty record", () => {
    // Order lines are written at completion, so a draft has none — and the
    // section said "no ingredient lines captured yet", which is also what a
    // BOM with nothing in it earns.
    currentOrder = { ...draftOrder, recipe_id: "rec-1" };
    currentPlanned = {
      entries: [
        {
          child_template_id: "tpl-oats",
          child_template_name: "Oats",
          consumed_qty: "2.000",
          unit: "kg",
          cost: "4.00",
          percentage_of_total: "100.00",
          cost_source: "avco",
        },
      ],
    };
    signInWith(["maker:read"]);
    renderPage();

    expect(screen.getByText("Planned consumption")).toBeInTheDocument();
    expect(screen.getByText("Oats")).toBeInTheDocument();
    expect(
      screen.queryByText(/no ingredients were recorded/i),
    ).not.toBeInTheDocument();
    currentPlanned = undefined;
  });

  it("says a draft would consume nothing when its BOM is empty", () => {
    currentOrder = { ...draftOrder, recipe_id: "rec-1" };
    currentPlanned = { entries: [] };
    signInWith(["maker:read"]);
    renderPage();

    expect(screen.getByText(/would consume nothing/i)).toBeInTheDocument();
    currentPlanned = undefined;
  });

  it("opens the produced item on its own page", () => {
    currentOrder = {
      ...draftOrder,
      status: "COMPLETED",
      produced_item_id: "item-jam",
      produced_item_name: "Jar of jam",
    };
    renderWithHeaderActions();
    openDots();

    fireEvent.click(screen.getByTestId("maker-detail-produced-item-link"));

    expect(screen.getByTestId("item-page")).toHaveTextContent("item-jam");
  });
});

describe("ProductionDetailPage — one quantity convention per screen", () => {
  it("writes the header summary and the complete dialog's plan alike", async () => {
    // The header said "Planowano 10 pcs" while the field beneath it hinted
    // "10 szt." — one screen, two conventions, three lines apart. Both now
    // come from the module's one quantity formatter.
    const setHeader = vi.fn();
    currentOrder = {
      ...draftOrder,
      planned_qty: "10.000",
      output_uom_symbol: "pcs",
    };
    signInWith(["maker:read", "maker:write", "items:write"]);

    await withLanguage("pl", () => {
      const qc = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      render(
        <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
          <QueryClientProvider client={qc}>
            <MemoryRouter initialEntries={["/maker/production/ord-1"]}>
              <Routes>
                <Route
                  path="/maker/production/:orderId"
                  element={<ProductionDetailPage />}
                />
              </Routes>
            </MemoryRouter>
          </QueryClientProvider>
        </PageHeaderContext.Provider>,
      );

      const subtitle = setHeader.mock.calls
        .map((call) => call[0]?.subtitle)
        .join(" ");
      expect(subtitle).toContain("Planowano 10 szt.");
      expect(subtitle).not.toMatch(/pcs/);
      // The count is said nowhere else, so a phone keeps the line.
      expect(setHeader).toHaveBeenCalledWith(
        expect.objectContaining({ subtitleOnPhone: true }),
      );

      fireEvent.click(screen.getByTestId("maker-detail-complete-button"));
      const input = screen.getByTestId("maker-complete-actual-qty-input");
      // What came out is asked, never filled in from the plan.
      expect(input).not.toHaveAttribute("placeholder");
      expect(screen.getByText(/w planie było 10 szt\./)).toBeInTheDocument();
    });
  });
});

describe("ProductionDetailPage — the forecast is the refusal's own list", () => {
  const orderShort = (items: ProductionOrder["shortage_items"]) => ({
    ...draftOrder,
    recipe_id: "rec-1",
    shortage_count: items?.length ?? 0,
    shortage_items: items,
  });

  const waxEntry = {
    child_template_id: "tpl-wax",
    child_template_name: "Soy wax",
    consumed_qty: "40.000",
    unit: "kg",
    cost: "4.00",
    percentage_of_total: "100.00",
    cost_source: "avco",
  };

  it("marks the rows the refusal names, straight from the server's list", () => {
    // The banner and the rows come from the same answer: the count and the
    // markers both follow the server's list, so the rows under "1 ingredient
    // short" carry their marker from the refusal itself.
    currentOrder = orderShort([
      {
        child_template_id: "tpl-wax",
        child_template_name: "Soy wax",
        needed: "40",
        available: "6",
        shortage: "34",
        uom_symbol: "kg",
        convertible: true,
      },
    ]);
    currentPlanned = { entries: [waxEntry] };
    signInWith(["maker:read"]);
    renderPage();

    expect(screen.getByText(/1 ingredient short/i)).toBeInTheDocument();
    expect(screen.getByTestId("maker-planned-short")).toHaveTextContent(
      /short 34 kg/,
    );
    currentPlanned = undefined;
  });

  it("says the units cannot be compared when the server could not either", () => {
    currentOrder = orderShort([
      {
        child_template_id: "tpl-wax",
        child_template_name: "Soy wax",
        needed: "1",
        available: "5",
        shortage: null,
        uom_symbol: "kg",
        convertible: false,
        available_uom_symbol: "pcs",
      },
    ]);
    currentPlanned = { entries: [waxEntry] };
    signInWith(["maker:read"]);
    renderPage();

    expect(screen.getByText(/1 ingredient short/i)).toBeInTheDocument();
    expect(screen.getByTestId("maker-planned-short")).toHaveTextContent(
      /units cannot be compared/,
    );
    expect(screen.queryByText(/short \d/)).not.toBeInTheDocument();
    currentPlanned = undefined;
  });
});

describe("ProductionDetailPage — undoing a completed run", () => {
  const completed: ProductionOrder = {
    ...draftOrder,
    status: "COMPLETED",
    actual_qty: "2",
    completed_at: "2026-01-02T00:00:00Z",
  };

  it("takes a completed run back after asking, for a manager", () => {
    // A completed run offered only Duplicate: a typo of 20 for 2 took ten
    // times the ingredients out of stock with no way back from this page.
    currentOrder = completed;
    reverseMutate.mockClear();
    signInWith(["maker:read", "maker:write", "maker:manage", "items:write"]);
    renderWithHeaderActions();
    openDots();

    fireEvent.click(screen.getByTestId("maker-detail-reverse-button"));
    expect(reverseMutate).not.toHaveBeenCalled();
    expect(
      screen.getByText(/go back where they were taken from/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Yes, undo finish" }));

    expect(reverseMutate).toHaveBeenCalledWith("ord-1");
  });

  it("tells the floor account why it cannot undo the run", () => {
    currentOrder = completed;
    signInWith(["maker:read", "maker:write", "items:write"]);
    renderWithHeaderActions();
    openDots();
    const undo = screen.getByTestId("maker-detail-reverse-button");
    expect(undo).toBeDisabled();
    expect(undo).toHaveAccessibleDescription(
      /ask someone who can manage production/i,
    );
    expect(
      screen.getByText(/ask someone who can manage production/i),
    ).toBeVisible();
  });

  it("offers no undo where nothing was posted, or once it is undone", () => {
    signInWith(["maker:read", "maker:write", "maker:manage", "items:write"]);
    for (const status of ["DRAFT", "CANCELLED", "REVERSED"] as const) {
      currentOrder = { ...draftOrder, status };
      const { unmount } = renderWithHeaderActions();
      const dots = screen.queryByRole("button", { name: "More actions" });
      if (dots) fireEvent.click(dots);
      expect(screen.queryByTestId("maker-detail-reverse-button")).toBeNull();
      unmount();
    }
  });
});

describe("ProductionDetailPage — the draft says when its quantities are read", () => {
  it("tells the reader the BOM is read at completion, not frozen at creation", () => {
    // Editing a BOM line while an order is open changes what that order
    // will take off the shelf — a recorded design decision (fresh
    // expansion, the recipe journal as its witness). The draft shows the
    // forecast as a forecast: the section says the quantities are read from
    // the BOM when the run closes.
    currentOrder = { ...draftOrder, recipe_id: "rec-1" };
    currentPlanned = {
      entries: [
        {
          child_template_id: "tpl-oats",
          child_template_name: "Oats",
          consumed_qty: "2.000",
          unit: "kg",
          cost: "4.00",
          percentage_of_total: "100.00",
          cost_source: "avco",
        },
      ],
    };
    signInWith(["maker:read"]);
    renderPage();

    expect(
      screen.getByText(/read from the recipe when the batch closes/i),
    ).toBeInTheDocument();
    currentPlanned = undefined;
  });

  it("says each ingredient starts at what the run takes and can be changed", () => {
    // The ingredients leave stock as entered in the completion dialog, which
    // starts each at what the run takes; its hint says so before the click,
    // and covers scrap and overproduction too.
    currentOrder = { ...draftOrder, recipe_id: "rec-1" };
    currentPlanned = { entries: [] };
    renderPage();

    fireEvent.click(screen.getByTestId("maker-detail-complete-button"));
    expect(
      screen.getByText(/Ingredients used are entered below/i),
    ).toBeInTheDocument();
    currentPlanned = undefined;
  });
});

describe("ProductionDetailPage — closing a run dates its batch and names its ingredients' batches", () => {
  it("proposes the best-before from the day made and the shelf life and sends it with the batch chosen", async () => {
    server.use(
      http.get("*/api/v1/maker/production/ingredient-batches", () =>
        HttpResponse.json({
          ingredients: [
            {
              template_id: "tpl-honey",
              template_name: "Honey",
              uom_symbol: "kg",
              needed: "6",
              plan: [{ lot_id: "early", lot_name: "H-EARLY", quantity: "6" }],
              batches: [
                { lot_id: "early", lot_name: "H-EARLY", available: "10" },
                { lot_id: "late", lot_name: "H-LATE", available: "10" },
              ],
            },
          ],
        }),
      ),
    );
    currentOrder = {
      ...draftOrder,
      shelf_life_days: 30,
    };
    completeMutate.mockClear();
    renderPage();

    fireEvent.click(screen.getByTestId("maker-detail-complete-button"));
    const scan = await within(screen.getByRole("alertdialog")).findByTestId(
      "maker-batch-scan-input",
    );
    fireEvent.change(scan, { target: { value: "H-LATE" } });
    fireEvent.keyDown(scan, { key: "Enter" });
    typeWhatCameOut("5");
    const confirmButtons = screen.getAllByRole("button", {
      name: "Finish batch",
    });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    expect(completeMutate).toHaveBeenCalledWith({
      orderId: "ord-1",
      data: {
        actual_qty: "5",
        made_on: todayIso(),
        best_before: keepsUntil(30, todayIso()),
        ingredient_lots: [
          { template_id: "tpl-honey", lot_id: "late", quantity: "6" },
        ],
      },
    });
  });
});

describe("ProductionDetailPage — a batch under way", () => {
  const underWay: ProductionOrder = {
    ...draftOrder,
    status: "IN_PROGRESS",
    number: "BOCZ-0001",
    started_on: "2026-01-04",
    portions: [],
  };

  function renderWithHeader() {
    const setHeader = vi.fn();
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={["/maker/production/ord-1"]}>
            <Routes>
              <Route
                path="/maker/production/:orderId"
                element={<ProductionDetailPage />}
              />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );
    return setHeader;
  }

  it("heads the page with the product and the day, the number further down", () => {
    currentOrder = underWay;
    const setHeader = renderWithHeader();

    expect(setHeader).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: "Jar",
        subtitle: expect.stringMatching(/^Since .*4/),
      }),
    );
    expect(screen.getByTestId("maker-detail-number")).toHaveTextContent(
      "Document number: BOCZ-0001",
    );
  });

  it("keeps putting a ready part aside, notes and records folded", () => {
    currentOrder = underWay;
    renderWithHeader();

    const part = screen.getByTestId("maker-run-part");
    expect(part).not.toHaveAttribute("open");
    expect(part).toContainElement(
      screen.getByTestId("maker-portion-add-button"),
    );
    const records = screen.getByTestId("maker-run-records");
    expect(records).not.toHaveAttribute("open");
    expect(records).toContainElement(
      screen.getByRole("button", { name: /note/i }),
    );
  });

  it("opens the ready part once a batch has put one aside", () => {
    currentOrder = {
      ...underWay,
      portions: [
        { id: "p-1", qty: "1", made_on: "2026-01-05", lot_name: null },
      ] as ProductionOrder["portions"],
    };
    renderWithHeader();

    expect(screen.getByTestId("maker-run-part")).toHaveAttribute("open");
  });

  it("folds nothing once the batch is closed", () => {
    currentOrder = { ...draftOrder, status: "COMPLETED", notes: "salty" };
    renderWithHeader();

    expect(screen.queryByTestId("maker-run-records")).toBeNull();
    expect(screen.getByText("salty")).toBeInTheDocument();
  });
});

// What fills the slot is a trade add-on's; stood in for here so the file tests
// the mount point and what it hands over.
function SmokingLog({ data }: { data: SlotDataMap["maker_batch_extra"] }) {
  const own = data.order.meta_data?.cured_meats as
    { smoked_at_c?: number } | undefined;
  return (
    <p data-testid="smoking-log">
      {data.order.status}: smoked at {own?.smoked_at_c} °C
    </p>
  );
}

moduleRegistry.register({
  name: "cured_meats",
  routes: [],
  slots: [{ slot: "maker_batch_extra", component: slotComponent(SmokingLog) }],
});

describe("ProductionDetailPage — a trade add-on's log", () => {
  it("draws the add-on's section with the batch and the fields it keeps on it", () => {
    modulesOn.list = ["cured_meats"];
    currentOrder = {
      ...draftOrder,
      meta_data: { cured_meats: { smoked_at_c: 68 } },
    };
    renderPage();

    expect(screen.getByTestId("smoking-log")).toHaveTextContent(
      "DRAFT: smoked at 68 °C",
    );
  });

  it("draws nothing while the add-on is off for the organization", () => {
    modulesOn.list = [];
    currentOrder = draftOrder;
    renderPage();

    expect(screen.queryByTestId("smoking-log")).not.toBeInTheDocument();
  });
});

describe("ProductionDetailPage — a draft on a phone", () => {
  function renderOnPhone() {
    mockPhoneViewport();
    currentOrder = draftOrder;
    renderWithHeaderActions();
  }

  it("leads to the recipe from the dots, when the run names one", async () => {
    mockPhoneViewport();
    currentOrder = { ...draftOrder, recipe_id: "recipe-9" };
    renderWithHeaderActions();
    fireEvent.click(
      await screen.findByRole("button", { name: "More actions" }),
    );
    expect(screen.getByTestId("maker-detail-view-recipe")).toHaveTextContent(
      "View recipe",
    );
  });

  it("has starting in the bar, the rest on the page and behind the dots", async () => {
    renderOnPhone();

    const bar = await screen.findByRole("region", { name: "Actions" });
    expect(
      within(bar).getByTestId("maker-detail-start-button"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("maker-detail-complete-button"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    const sheet = screen.getByRole("dialog", { name: "More actions" });
    for (const id of ["duplicate", "cancel"]) {
      expect(
        within(sheet).getByTestId(`maker-detail-${id}-button`),
      ).toBeInTheDocument();
    }
  });

  it("only plans, for an account that may not post stock", async () => {
    signInWith(["maker:read", "maker:write"]);
    renderOnPhone();

    const bar = await screen.findByRole("region", { name: "Actions" });
    expect(
      within(bar).getByTestId("maker-detail-plan-button"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("maker-detail-start-button")).toBeNull();
    expect(screen.queryByTestId("maker-detail-complete-button")).toBeNull();
  });

  it.each([
    { status: "DRAFT", step: "complete" },
    { status: "IN_PROGRESS", step: "cancel" },
    { status: "COMPLETED", step: "reverse" },
  ] as const)(
    "keeps the $step dialog of a $status run across a change of width",
    ({ status, step }) => {
      signInWith(["maker:read", "maker:write", "maker:manage", "items:write"]);
      const resize = mockResizableViewport();
      currentOrder = { ...draftOrder, status, number: "PR/1" };
      renderWithHeaderActions();

      // Undoing a finished run stands behind the dots.
      if (step === "reverse") openDots();
      fireEvent.click(screen.getByTestId(`maker-detail-${step}-button`));
      const dialog = screen.getByRole("alertdialog");

      resize(true);
      expect(screen.getByRole("alertdialog")).toBe(dialog);
      resize(false);
      expect(screen.getByRole("alertdialog")).toBe(dialog);
    },
  );

  it("keeps a dialog opened from a phone's header when the window widens", () => {
    const resize = mockResizableViewport();
    currentOrder = { ...draftOrder, number: "PR/1" };
    renderWithHeaderActions();
    resize(true);

    fireEvent.click(screen.getByTestId("maker-detail-complete-button"));
    const dialog = screen.getByRole("alertdialog");

    resize(false);
    expect(screen.getByRole("alertdialog")).toBe(dialog);
  });
});

describe("ProductionDetailPage — a batch on a phone", () => {
  const underWay: ProductionOrder = {
    ...draftOrder,
    status: "IN_PROGRESS",
    number: "BOCZ-0001",
    started_on: "2026-01-04",
    notes: "slow fire",
    total_cost: "6.00",
    produced_item_id: "item-9",
    produced_item_name: "Smoked jar",
    lines: [
      {
        id: "line-1",
        production_order_id: "ord-1",
        child_template_id: "tpl-2",
        child_template_name: "Sugar",
        consumed_qty: "2",
        unit: "kg",
        unit_cost_snapshot: "3.00",
        cost_source: "fifo",
        source_location_id: null,
        shortfall_qty: null,
      },
    ],
    portions: [],
  };

  function renderOnPhone(order: ProductionOrder) {
    mockPhoneViewport();
    currentOrder = order;
    const setHeader = vi.fn();
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={["/maker/production/ord-1"]}>
            <Routes>
              <Route
                path="/maker/production/:orderId"
                element={<ProductionDetailPage />}
              />
              <Route path="/inventory/items/:id" element={<ItemPageProbe />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );
    return setHeader;
  }

  it("says under the title when the run should be ready", () => {
    const setHeader = renderOnPhone({
      ...underWay,
      steps: [{ text: "Cure", wait_minutes: "10080", done_on: null }],
    });

    expect(setHeader).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: "Jar",
        subtitle: expect.stringMatching(/^Ready /),
      }),
    );
  });

  it("keeps the ingredients and their cost behind one row", () => {
    renderOnPhone({ ...underWay, material_cost: "6.00" });

    const side = screen.getByTestId("maker-run-side");
    expect(side).not.toHaveAttribute("open");
    expect(side).toHaveTextContent("Ingredients and cost");
    expect(side).toHaveTextContent("Sugar");
    expect(screen.getByTestId("maker-run-cost")).toHaveTextContent("6.00");
  });

  it("keeps the ready part and the records folded, a row each", () => {
    renderOnPhone(underWay);

    const part = screen.getByTestId("maker-run-part");
    expect(part).not.toHaveAttribute("open");
    expect(part).toContainElement(
      screen.getByTestId("maker-portion-add-button"),
    );
    const records = screen.getByTestId("maker-run-records");
    expect(records).not.toHaveAttribute("open");
    expect(records).toHaveTextContent("slow fire");
  });

  it("names the ingredients without a cost under the figure", () => {
    const [line] = underWay.lines!;
    renderOnPhone({
      ...underWay,
      lines: [{ ...line!, unit_cost_snapshot: null }],
    });

    const gap = screen.getByText(/missing from this total: Sugar/);
    expect(
      within(screen.getByTestId("maker-run-cost")).getByText("—"),
    ).toHaveAttribute("aria-describedby", gap.id);
  });

  it("goes to the produced item from its card", () => {
    renderOnPhone(underWay);

    expect(screen.getByText("Smoked jar")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("maker-detail-produced-item-link"));
    expect(screen.getByTestId("item-page")).toHaveTextContent("item-9");
  });
});

describe("ProductionDetailPage — a finished run", () => {
  const finished: ProductionOrder = {
    ...draftOrder,
    status: "COMPLETED",
    recipe_id: "recipe-9",
    number: "PR/1",
    actual_qty: "4",
    started_on: "2020-12-30",
    production_date: "2021-01-07",
    total_cost: "6.00",
    good_batch: true,
    notes: "a little dry",
    produced_item_id: "item-9",
    produced_item_name: "Smoked jar",
    output_lot_id: "lot-1",
    output_lot_name: "20210107-1",
    output_lot_status: "available",
    steps: [{ text: "Cure", done_on: "2020-12-30" }],
    lines: [
      {
        id: "line-1",
        production_order_id: "ord-1",
        child_template_id: "tpl-2",
        child_template_name: "Sugar",
        consumed_qty: "2",
        unit: "kg",
        unit_cost_snapshot: "3.00",
        cost_source: "fifo",
        source_location_id: null,
        shortfall_qty: null,
      },
    ],
  };

  beforeEach(() => {
    signInWith([
      "maker:read",
      "maker:write",
      "maker:manage",
      "items:write",
      "inventory:write",
    ]);
  });

  function headerOf(order: ProductionOrder) {
    currentOrder = order;
    const setHeader = vi.fn();
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <ProductionDetailPage />
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );
    return setHeader.mock.lastCall![0] as PageHeaderData;
  }

  it("names the product and the days it took", () => {
    const header = headerOf(finished);

    expect(header.title).toBe("Jar");
    expect(header.subtitle).toMatch(/Dec 30, 2020 to .*Jan 7, 2021/);
  });

  it("names one day for a run made in one go", () => {
    const header = headerOf({ ...finished, started_on: null });

    expect(header.subtitle).toMatch(/^Thursday, Jan 7, 2021$/);
  });

  it("reads result, making, ingredients, label and note, each once", () => {
    currentOrder = finished;
    renderPage();

    expect(screen.getByTestId("maker-run-result")).toBeInTheDocument();
    expect(screen.getByTestId("maker-timeline-step")).toHaveTextContent("Cure");
    expect(screen.getAllByText("Sugar")).toHaveLength(1);
    expect(screen.getByTestId("maker-output-batch-code")).toHaveTextContent(
      "20210107-1",
    );
    expect(screen.getByText("a little dry")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("Created")).toBeNull();
  });

  it("keeps everything else behind the dots", () => {
    currentOrder = finished;
    renderWithHeaderActions();

    expect(screen.getByTestId("maker-print-batch-labels")).toBeInTheDocument();
    expect(screen.getByTestId("maker-detail-make-again")).toBeInTheDocument();
    expect(screen.queryByTestId("maker-detail-reverse-button")).toBeNull();
    openDots();
    for (const id of [
      "maker-detail-good-batch",
      "maker-open-batch-record",
      "maker-detail-view-recipe",
      "maker-detail-produced-item-link",
      "maker-detail-stock-moves",
      "maker-detail-duplicate-button",
      "maker-hold-batch",
      "maker-detail-reverse-button",
    ]) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    expect(screen.queryByTestId("maker-release-batch")).toBeNull();
  });

  it("opens the stock movements from the dots", () => {
    currentOrder = finished;
    renderWithHeaderActions();
    openDots();

    fireEvent.click(screen.getByTestId("maker-detail-stock-moves"));

    const sheet = screen.getByRole("dialog", { name: "Stock moves" });
    expect(sheet).toHaveTextContent("Nothing moved in stock.");
  });

  it("marks an especially good run, and takes the mark back from the dots", () => {
    updateMutate.mockClear();
    currentOrder = finished;
    renderWithHeaderActions();
    openDots();

    const item = screen.getByTestId("maker-detail-good-batch");
    expect(item).toHaveTextContent("Remove “especially good”");
    fireEvent.click(item);

    expect(updateMutate).toHaveBeenCalledWith({
      orderId: "ord-1",
      data: { good_batch: false },
    });
  });

  it("says a run on hold is on hold and offers its release", () => {
    currentOrder = { ...finished, output_lot_status: "quarantined" };
    renderWithHeaderActions();

    expect(screen.getByTestId("maker-output-batch-card")).toHaveTextContent(
      /on hold|quarantine/i,
    );
    openDots();
    expect(screen.getByTestId("maker-release-batch")).toBeInTheDocument();
    expect(screen.queryByTestId("maker-hold-batch")).toBeNull();
  });

  it("says a run was taken back, without its result", () => {
    currentOrder = { ...finished, status: "REVERSED" };
    renderPage();

    expect(screen.getByTestId("maker-run-undone")).toBeInTheDocument();
    expect(screen.queryByTestId("maker-run-result")).toBeNull();
    expect(screen.getByTestId("maker-run-ingredients")).toHaveTextContent(
      "Ingredients taken and put back",
    );
  });

  it("says why a run was cancelled", () => {
    currentOrder = {
      ...draftOrder,
      status: "CANCELLED",
      cancel_reason: "the fridge failed",
    };
    renderPage();

    expect(screen.getByText("the fridge failed")).toBeInTheDocument();
    expect(screen.queryByTestId("maker-run-result")).toBeNull();
    expect(screen.queryByTestId("maker-output-batch-card")).toBeNull();
  });

  it("has printing and making again in a phone's bar", () => {
    mockPhoneViewport();
    currentOrder = finished;
    renderWithHeaderActions();

    const bar = screen.getByRole("region", { name: "Actions" });
    expect(
      within(bar).getByTestId("maker-print-batch-labels"),
    ).toHaveTextContent("Labels");
    expect(
      within(bar).getByTestId("maker-detail-make-again"),
    ).toHaveTextContent("Again");
  });

  it("adds the best-before the run was closed without", async () => {
    let sent: unknown;
    server.use(
      http.put("*/api/v1/items/item-9", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ id: "item-9" });
      }),
    );
    currentOrder = finished;
    renderPage();

    fireEvent.click(screen.getByTestId("maker-add-best-before"));
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByTestId("maker-add-best-before-days-7"));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });

    await vi.waitFor(() =>
      // Seven days from the day it was made.
      expect(sent).toEqual({ expiry_date: "2021-01-14" }),
    );
  });

  it("offers no best-before to an account that may not change the product", () => {
    signInWith(["maker:read"]);
    currentOrder = finished;
    renderPage();

    expect(screen.queryByTestId("maker-add-best-before")).toBeNull();
  });
});
