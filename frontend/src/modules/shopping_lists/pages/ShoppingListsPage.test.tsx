import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { BrowserRouter, MemoryRouter, Route, Routes } from "react-router-dom";
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
  type QueryState,
  type UseQueryResult,
} from "@tanstack/react-query";
import { AxiosError } from "axios";
import ShoppingListsPage from "./ShoppingListsPage";
import { useAuthStore } from "@/store/authStore";
import i18n from "@/i18n/config";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import { useShoppingLists } from "../hooks/useShoppingLists";
import type { ShoppingList } from "../types/shopping";

vi.mock("../hooks/useShoppingLists", () => ({
  useShoppingLists: vi.fn(),
  useShoppingListStats: vi.fn(() => ({})),
  useDeleteShoppingList: vi.fn(() => ({
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    isPending: false,
  })),
  useUpdateShoppingList: vi.fn(() => ({
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    isPending: false,
  })),
}));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});

/**
 * A hook answer as React Query really gives one: read off a real cache entry
 * rather than written by hand, so the flags the page reads cannot claim a
 * state the query never has.
 */
function answer<TData>(
  state: Partial<QueryState<TData>>,
): UseQueryResult<TData> {
  const client = new QueryClient();
  const queryKey = ["shopping-lists", "test"];
  const query = client.getQueryCache().build<TData, Error>(client, {
    queryKey,
  });
  query.setState(state);
  return new QueryObserver<TData>(client, { queryKey }).getCurrentResult();
}

/** A list as the endpoint answers with it, with every field the contract requires. */
function shoppingList(overrides: Partial<ShoppingList> = {}): ShoppingList {
  return {
    id: "list-1",
    organization_id: "hh-1",
    name: "Biedronka Shopping",
    created_by: "user-1",
    status: "active",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("ShoppingListsPage", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await i18n.changeLanguage("en");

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
        // Creating, renaming and deleting a list are writes.
        permissions: ["shopping_lists:read", "shopping_lists:write"],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      isAuthenticated: true,
    });
  });

  it("should render loading spinner initially", () => {
    vi.mocked(useShoppingLists).mockReturnValue(
      answer<ShoppingList[]>({ status: "pending", fetchStatus: "fetching" }),
    );

    const { container } = render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <ShoppingListsPage />
          </BrowserRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    expect(container.querySelector(".animate-spin")).toBeInTheDocument();
  });

  it("should render empty state when no lists exist", async () => {
    vi.mocked(useShoppingLists).mockReturnValue(
      answer<ShoppingList[]>({ status: "success", data: [] }),
    );

    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <ShoppingListsPage />
          </BrowserRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    const createBtn = await screen.findByRole("button", { name: /New list/i });
    expect(createBtn).toBeInTheDocument();
  });

  it("does not tell a reader to create a list they cannot create", async () => {
    useAuthStore.setState({
      user: {
        ...useAuthStore.getState().user!,
        permissions: ["shopping_lists:read"],
      },
    });
    vi.mocked(useShoppingLists).mockReturnValue(
      answer<ShoppingList[]>({ status: "success", data: [] }),
    );

    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <ShoppingListsPage />
          </BrowserRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    expect(
      await screen.findByText(/will appear here once someone creates them/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/create your first/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /New list/i }),
    ).not.toBeInTheDocument();
  });

  it("should render shopping lists when data exists", async () => {
    vi.mocked(useShoppingLists).mockReturnValue(
      answer<ShoppingList[]>({ status: "success", data: [shoppingList()] }),
    );

    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <ShoppingListsPage />
          </BrowserRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Biedronka Shopping/i)).toBeInTheDocument();
    });
  });

  it("should register create new list button in header", async () => {
    vi.mocked(useShoppingLists).mockReturnValue(
      answer<ShoppingList[]>({ status: "success", data: [shoppingList()] }),
    );

    const mockSetHeader = vi.fn();

    render(
      <PageHeaderContext.Provider
        value={{ data: {}, setHeader: mockSetHeader }}
      >
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <ShoppingListsPage />
          </BrowserRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    await waitFor(() => {
      expect(mockSetHeader).toHaveBeenCalledWith(
        expect.objectContaining({ actions: expect.anything() }),
      );
    });
  });

  it("shows one create control and no search on an empty page", async () => {
    vi.mocked(useShoppingLists).mockReturnValue(
      answer<ShoppingList[]>({ status: "success", data: [] }),
    );

    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <ShoppingListsPage />
          </BrowserRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    // The header action is registered through the page header context, which
    // the test does not draw; the empty state's own button is the only one
    // on screen, and there is nothing to search.
    expect(
      await screen.findByRole("button", { name: /New list/i }),
    ).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/search lists/i)).toBeNull();
  });

  it("should show the reason the server gave on fetch failure", async () => {
    const refusal = Object.assign(new AxiosError("Request failed"), {
      response: { data: { detail: "Your session ended" } },
    });
    vi.mocked(useShoppingLists).mockReturnValue(
      answer<ShoppingList[]>({ status: "error", error: refusal }),
    );

    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <ShoppingListsPage />
          </BrowserRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Your session ended")).toBeInTheDocument();
    });
  });

  it("should not show the HTTP library's own sentence when there is no reason", async () => {
    // axios names a failure "Request failed with status code 500"; that is a
    // library string, not a message anybody wrote for a reader.
    vi.mocked(useShoppingLists).mockReturnValue(
      answer<ShoppingList[]>({
        status: "error",
        error: new Error("Request failed with status code 500"),
      }),
    );

    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <ShoppingListsPage />
          </BrowserRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    await waitFor(() => {
      expect(
        screen.getByText("Could not load your shopping lists"),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText(/status code 500/)).not.toBeInTheDocument();
  });

  it("should navigate to list detail when clicking on list", async () => {
    vi.mocked(useShoppingLists).mockReturnValue(
      answer<ShoppingList[]>({ status: "success", data: [shoppingList()] }),
    );

    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <Routes>
              <Route path="/" element={<ShoppingListsPage />} />
              <Route path="/shopping-lists/list-1" element={<p>The list</p>} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("link", { name: /Biedronka Shopping/i }),
    );

    expect(await screen.findByText("The list")).toBeInTheDocument();
  });

  it("says a search matched nothing and offers the way back to all lists", async () => {
    // A search that matches no list is not an account without lists: the
    // cards vanish under a bare "0 results" count unless the screen explains
    // it and offers the way back.
    vi.mocked(useShoppingLists).mockReturnValue(
      answer<ShoppingList[]>({ status: "success", data: [shoppingList()] }),
    );

    const user = userEvent.setup();
    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <ShoppingListsPage />
          </BrowserRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    await user.type(await screen.findByPlaceholderText(/search lists/i), "zzz");

    const empty = await screen.findByTestId("empty-state");
    expect(empty).toHaveTextContent("No lists match your search");
    expect(empty).toHaveTextContent("zzz");
    expect(screen.queryByText(/Biedronka Shopping/i)).not.toBeInTheDocument();

    await user.click(
      within(empty).getByRole("button", { name: "Clear search" }),
    );

    expect(await screen.findByText(/Biedronka Shopping/i)).toBeInTheDocument();
    expect(screen.queryByTestId("empty-state")).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText(/search lists/i)).toHaveValue("");
  });

  it("should open create list modal when clicking create button", async () => {
    vi.mocked(useShoppingLists).mockReturnValue(
      answer<ShoppingList[]>({ status: "success", data: [] }),
    );

    const user = userEvent.setup();

    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <ShoppingListsPage />
          </BrowserRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    const createBtn = await screen.findByRole("button", { name: /New list/i });
    await user.click(createBtn);

    expect(
      await screen.findByText(/New shopping list|Nowa lista zakupów/i),
    ).toBeInTheDocument();
  });

  it("uses the header's word in the empty state and registers no second button", async () => {
    // The empty page carries one control: the empty state's button, worded as
    // the header's is, so a reader cannot read two ways to start a list.
    vi.mocked(useShoppingLists).mockReturnValue(
      answer<ShoppingList[]>({ status: "success", data: [] }),
    );

    const mockSetHeader = vi.fn();

    render(
      <PageHeaderContext.Provider
        value={{ data: {}, setHeader: mockSetHeader }}
      >
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <ShoppingListsPage />
          </BrowserRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    await screen.findByRole("button", { name: "New list" });

    const calls = mockSetHeader.mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[calls.length - 1][0].actions).toBeUndefined();
  });
});
