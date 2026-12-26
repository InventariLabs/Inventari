import { useMemo, useState, type ReactNode } from "react";
import { act, render, screen, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import ShoppingListDetailPage from "./ShoppingListDetailPage";
import { useAuthStore } from "@/store/authStore";
import { mockPhoneViewport } from "@/test/viewport";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  useShoppingListDetail,
  useToggleShoppingItem,
  useUpdateShoppingList,
} from "../hooks/useShoppingLists";

function ShellWrapper({ children }: { children: ReactNode }) {
  const [headerData, setHeaderData] = useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider
      value={{ data: headerData, setHeader: setHeaderData }}
    >
      {headerData.title && <h1>{headerData.title}</h1>}
      {headerData.subtitle && <p>{headerData.subtitle}</p>}
      {headerData.actions}
      {children}
    </PageHeaderContext.Provider>
  );
}

vi.mock("../hooks/useShoppingLists", () => ({
  useShoppingListDetail: vi.fn(),
  useToggleShoppingItem: vi.fn(() => ({
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    isPending: false,
  })),
  useUpdateShoppingList: vi.fn(() => ({
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    isPending: false,
  })),
  useConvertToPO: vi.fn(() => ({
    mutateAsync: vi.fn().mockResolvedValue({
      po_id: "po-1",
      po_number: "PO/2026/0001",
      converted_count: 1,
      skipped_count: 0,
      skipped_items: [],
    }),
    isPending: false,
  })),
  useClearPurchasedItems: vi.fn(() => ({
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    isPending: false,
  })),
  useDeleteShoppingItem: vi.fn(() => ({
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    isPending: false,
  })),
}));

const makeQueryResult = <T = unknown,>(
  data: T,
  isLoading = false,
  error: unknown = null,
) =>
  ({
    data,
    isLoading,
    error,
    isError: !!error,
    isSuccess: !isLoading && !error,
    isPending: isLoading,
    status: error ? "error" : isLoading ? "pending" : "success",
    fetchStatus: "idle",
    isFetching: false,
    isPaused: false,
    isLoadingError: false,
    isRefetchError: false,
    isPlaceholderData: false,
    dataUpdatedAt: 0,
    errorUpdatedAt: 0,
    failureCount: 0,
    failureReason: null,
    errorUpdateCount: 0,
    isFetched: true,
    isFetchedAfterMount: true,
    isInitialLoading: false,
    isRefetching: false,
    isStale: false,
    refetch: vi.fn(),
  }) as unknown as ReturnType<typeof useShoppingListDetail>;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
    },
  },
});

const mockToggle = (mutateAsync: ReturnType<typeof vi.fn>) =>
  vi.mocked(useToggleShoppingItem).mockReturnValue({
    mutateAsync,
    isPending: false,
  } as unknown as ReturnType<typeof useToggleShoppingItem>);

describe("ShoppingListDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      user: {
        is_blocked: false,
        is_active: true,
        is_superuser: false,
        id: "1",
        full_name: "Test User",
        email: "test@example.com",
        preferred_language: "en",
        role: "user",
        // Ticking an item off and clearing the purchased ones are writes.
        permissions: ["shopping_lists:read", "shopping_lists:write"],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      isAuthenticated: true,
    });
  });

  const renderWithRouter = (id: string) => {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/shopping-lists/${id}`]}>
          <ModulesProvider>
            <Routes>
              <Route
                path="/shopping-lists/:id"
                element={
                  <ShellWrapper>
                    <ShoppingListDetailPage />
                  </ShellWrapper>
                }
              />
            </Routes>
          </ModulesProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it("should render list details and items", async () => {
    const mockList = {
      id: "list-1",
      name: "Weekly Shopping",
      items: [
        {
          id: "item-1",
          name: "Milk",
          quantity: 2,
          unit: "pcs",
          is_purchased: false,
          priority: 0,
          source: "manual",
        },
        {
          id: "item-2",
          name: "Bread",
          quantity: 1,
          unit: "pcs",
          is_purchased: true,
          priority: 0,
          source: "manual",
        },
      ],
    };

    vi.mocked(useShoppingListDetail).mockReturnValue(makeQueryResult(mockList));

    renderWithRouter("list-1");

    expect(await screen.findByText(/Weekly Shopping/i)).toBeInTheDocument();
    expect(screen.getByText(/Milk/i)).toBeInTheDocument();
    expect(screen.getByText(/Bread/i)).toBeInTheDocument();

    expect(screen.getByText(/1 (do kupna|to buy)/i)).toBeInTheDocument();
    expect(screen.getByText(/1 (kupione|purchased)/i)).toBeInTheDocument();
  });

  it("says a completed list is done and offers Reactivate instead of Add", async () => {
    const reactivate = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useUpdateShoppingList).mockReturnValue({
      mutateAsync: reactivate,
      isPending: false,
    } as unknown as ReturnType<typeof useUpdateShoppingList>);
    vi.mocked(useShoppingListDetail).mockReturnValue(
      makeQueryResult({
        id: "list-1",
        name: "Last week",
        status: "completed",
        items: [
          {
            id: "item-1",
            name: "Milk",
            quantity: 2,
            unit: "pcs",
            is_purchased: false,
            priority: 0,
            source: "manual",
          },
        ],
      }),
    );

    renderWithRouter("list-1");

    expect(await screen.findByText(/This list is done/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Product$|^Add$/i }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /From recipes/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Reactivate/i }));
    expect(reactivate).toHaveBeenCalledWith({ id: "list-1", status: "active" });
  });

  it("should show empty state message", async () => {
    vi.mocked(useShoppingListDetail).mockReturnValue(
      makeQueryResult({
        id: "list-1",
        name: "Empty List",
        organization_id: "org-1",
        created_by: "user-1",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        items: [],
      }),
    );

    renderWithRouter("list-1");

    expect(
      await screen.findByText(/Lista jest pusta|List is empty/i),
    ).toBeInTheDocument();
    // The empty state must not send the reader to auto-suggestions, which
    // this screen does not have — the door it names must be one that is on
    // the screen ("Add item").
    expect(screen.queryByText(/auto-sugestii|auto-suggestions/i)).toBeNull();
    expect(
      screen.getAllByRole("button", { name: /dodaj|add/i }).length,
    ).toBeGreaterThan(0);
  });

  it("should toggle item purchased status", async () => {
    const mockList = {
      id: "list-1",
      name: "List",
      items: [
        {
          id: "item-1",
          name: "Milk",
          quantity: 1,
          unit: "pcs",
          is_purchased: false,
          priority: 0,
          source: "manual",
        },
      ],
    };

    const mockMutateAsync = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useShoppingListDetail).mockReturnValue(makeQueryResult(mockList));
    mockToggle(mockMutateAsync);

    renderWithRouter("list-1");

    const item = await screen.findByText(/Milk/i);
    fireEvent.click(item);

    expect(mockMutateAsync).toHaveBeenCalledWith({
      itemId: "item-1",
      currentStatus: false,
    });
  });

  it("keeps Add in a phone's header and clearing behind the three dots", async () => {
    mockPhoneViewport();
    vi.mocked(useShoppingListDetail).mockReturnValue(
      makeQueryResult({
        id: "list-1",
        name: "Weekly Shopping",
        items: [
          {
            id: "item-1",
            name: "Bread",
            quantity: 1,
            unit: "pcs",
            is_purchased: true,
            priority: 0,
            source: "manual",
          },
        ],
      }),
    );

    renderWithRouter("list-1");

    fireEvent.click(
      await screen.findByRole("button", {
        name: /More actions|Więcej akcji/,
      }),
    );
    const sheet = screen.getByRole("dialog", {
      name: /More actions|Więcej akcji/,
    });
    expect(
      within(sheet).getByRole("button", {
        name: /Clear purchased|Wyczyść kupione/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^(Product|Add|Dodaj)$/ }),
    ).toBeInTheDocument();
  });

  it("draws a phone's list as rows with ticking outside and deleting behind a press", async () => {
    mockPhoneViewport();
    const toggle = vi.fn().mockResolvedValue(undefined);
    mockToggle(toggle);
    const line = {
      unit: "pcs",
      is_purchased: false,
      priority: 0,
      source: "manual",
    };
    vi.mocked(useShoppingListDetail).mockReturnValue(
      makeQueryResult({
        id: "list-1",
        name: "Weekly Shopping",
        items: [
          {
            ...line,
            id: "item-1",
            name: "Milk",
            quantity: 2,
            priority: 2,
            estimated_price: 3.5,
          },
          {
            ...line,
            id: "item-2",
            name: "Bread",
            quantity: 1,
            is_purchased: true,
          },
        ],
      }),
    );

    renderWithRouter("list-1");

    const toBuy = await screen.findByTestId("shopping-list-to-buy");
    const milk = within(toBuy).getByTestId("shopping-list-row");
    expect(milk).toHaveTextContent(/Milk/);
    expect(milk).toHaveTextContent(/Urgent/);
    expect(milk).toHaveTextContent(/~.*3[.,]50/);
    expect(
      within(screen.getByTestId("shopping-list-purchased")).getByText("Bread"),
    ).toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: "Delete Milk" }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(milk).getByRole("button", { name: /^Milk/ }));
    expect(
      within(milk).getByRole("button", { name: "Delete Milk" }),
    ).toBeInTheDocument();
    expect(toggle).not.toHaveBeenCalled();

    fireEvent.click(within(milk).getByTestId("purchase-checkbox"));
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(toBuy.lastElementChild?.lastElementChild).toBe(
      screen.getByTestId("shopping-list-add-row"),
    );
  });

  /** One line that moves to the other group when the server answers. */
  const mockMovingLine = () => {
    let bought = false;
    let redraw: (bought: boolean) => void = () => {};
    vi.mocked(useShoppingListDetail).mockImplementation(function useMoving() {
      const [drawn, setDrawn] = useState(bought);
      redraw = setDrawn;
      const list = useMemo(
        () => ({
          id: "list-1",
          name: "Weekly Shopping",
          items: [
            {
              id: "item-1",
              name: "Milk",
              quantity: 1,
              is_purchased: drawn,
              priority: 0,
              source: "manual",
            },
          ],
        }),
        [drawn],
      );
      return makeQueryResult(list);
    });
    return () => {
      bought = !bought;
      act(() => redraw(bought));
    };
  };

  const tick = () => screen.getByTestId("purchase-checkbox");

  /** jsdom never matches `:focus-visible`, which a browser gives a key press. */
  const focusByKeyboard = (element: HTMLElement) => {
    element.focus();
    vi.spyOn(element, "matches").mockImplementation(
      (selector) => selector === ":focus-visible",
    );
  };

  describe.each([
    ["a phone", mockPhoneViewport],
    ["a desktop", () => {}],
  ])("on %s", (_, setViewport) => {
    it("keeps the focus on a tick Space moved to the other group", async () => {
      setViewport();
      const answer = mockMovingLine();
      renderWithRouter("list-1");
      const user = userEvent.setup();

      for (const pressed of ["true", "false"]) {
        const before = tick();
        focusByKeyboard(before);
        await user.keyboard(" ");
        answer();

        expect(tick()).not.toBe(before);
        expect(tick()).toHaveAttribute("aria-pressed", pressed);
        expect(tick()).toHaveFocus();
      }
    });

    it("leaves the focus alone after a pointer's press", async () => {
      setViewport();
      const answer = mockMovingLine();
      renderWithRouter("list-1");

      await userEvent.setup().click(tick());
      answer();

      expect(tick()).toHaveAttribute("aria-pressed", "true");
      expect(document.body).toHaveFocus();
    });

    it("does not pull the focus back from where it went meanwhile", async () => {
      setViewport();
      const answer = mockMovingLine();
      renderWithRouter("list-1");
      const user = userEvent.setup();

      focusByKeyboard(tick());
      await user.keyboard(" ");
      const elsewhere = screen.getByRole("button", {
        name: /^(Product|Add|Dodaj)$/,
      });
      elsewhere.focus();
      answer();

      expect(elsewhere).toHaveFocus();
    });
  });
});
