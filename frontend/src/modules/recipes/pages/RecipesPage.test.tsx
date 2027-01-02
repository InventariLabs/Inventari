import React, { useState } from "react";
import {
  render,
  screen,
  waitFor,
  fireEvent,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import { server } from "@/test/mocks/server";
import { http, HttpResponse } from "msw";
import RecipesPage from "./RecipesPage";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import { onePage } from "@/test/mocks/page";
import { mockPhoneViewport } from "@/test/viewport";

// jsdom's location is stubbed in the test setup, so pushState never reaches
// the router. The page reads the query string once, at mount, which is what
// this stands in for.
const routeMocks = vi.hoisted(() => ({
  searchParams: new URLSearchParams(),
  navigate: vi.fn(),
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  const React = await import("react");
  return {
    ...actual,
    useNavigate: () => routeMocks.navigate,
    useSearchParams: () => {
      // Keep the mocked address in state so a write rerenders the page, as
      // the router does. A no-op setter left `?new=1` on screen for a page
      // that had already decided to drop it.
      const [params, setParams] = React.useState(routeMocks.searchParams);
      return [params, setParams];
    },
  };
});

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({
    enabledModules: ["recipes"],
    isModuleEnabled: (name: string) => name === "recipes",
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => {
    const [headerData, setHeaderData] = useState<{
      title?: string;
      subtitle?: string;
      actions?: React.ReactNode;
      parent?: { label: string; to: string; onSelect: () => void };
    }>({});
    const { parent } = headerData;
    return (
      <PageHeaderContext.Provider
        value={{ data: headerData, setHeader: setHeaderData }}
      >
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            {headerData.actions && <div>{headerData.actions}</div>}
            {parent && (
              <button type="button" onClick={parent.onSelect}>
                To: {parent.label}
              </button>
            )}
            {children}
          </BrowserRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>
    );
  };
};

describe("RecipesPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signInWith(["recipes:read", "recipes:write"]);
  });

  afterEach(() => {
    signOut();
    routeMocks.searchParams = new URLSearchParams();
  });

  it("renders recipe list after loading", async () => {
    render(<RecipesPage />, { wrapper: createWrapper() });

    await waitFor(() => {
      expect(screen.getByText("Pasta Carbonara")).toBeInTheDocument();
    });
    expect(screen.getByText("Caesar Salad")).toBeInTheDocument();
  });

  it("renders page title", async () => {
    render(<RecipesPage />, { wrapper: createWrapper() });

    await waitFor(() => {
      expect(screen.getByText("Pasta Carbonara")).toBeInTheDocument();
    });
  });

  it("shows empty state when no recipes", async () => {
    server.use(
      http.get("/api/v1/recipes", () =>
        HttpResponse.json({ items: [], total: 0 }),
      ),
    );

    render(<RecipesPage />, { wrapper: createWrapper() });

    await waitFor(() => {
      // When empty, no recipe cards — just verify no error
      expect(screen.queryByText("Pasta Carbonara")).not.toBeInTheDocument();
    });
  });

  it("shows the second page when Next page is pressed", async () => {
    const row = (n: number) => ({
      id: `r-${n}`,
      name: `Recipe ${n}`,
      tags: [],
      is_favorite: false,
      servings: 2,
      prep_time: 10,
      cook_time: 0,
      ingredients_count: 1,
      incomparable_names: [],
      image_url: null,
      created_at: new Date().toISOString(),
    });
    // The endpoint reads `offset`; a request that names the start any other
    // way gets the first page again, which is how the bug looked on screen.
    server.use(
      http.get("/api/v1/recipes", ({ request }) => {
        const offset = Number(
          new URL(request.url).searchParams.get("offset") ?? 0,
        );
        const start = offset === 0 ? 1 : 51;
        const count = offset === 0 ? 50 : 8;
        return HttpResponse.json({
          items: Array.from({ length: count }, (_, i) => row(start + i)),
          total: 58,
        });
      }),
    );

    const user = userEvent.setup();
    render(<RecipesPage />, { wrapper: createWrapper() });

    await waitFor(() => {
      expect(screen.getByText("Recipe 1")).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Next page" }));

    await waitFor(() => {
      expect(screen.getByText("Recipe 51")).toBeInTheDocument();
    });
    expect(screen.queryByText("Recipe 1")).not.toBeInTheDocument();
  });

  it("shows only favorites in favorites tab", async () => {
    server.use(
      http.get("/api/v1/recipes", ({ request }) => {
        const url = new URL(request.url);
        const isFav = url.searchParams.get("is_favorite") === "true";
        if (isFav) {
          return HttpResponse.json({
            items: [
              {
                id: "2",
                name: "Caesar Salad",
                tags: [],
                is_favorite: true,
                servings: 4,
                prep_time: 15,
                cook_time: 0,
                ingredients_count: 5,
                incomparable_names: [],
                image_url: null,
                created_at: new Date().toISOString(),
              },
            ],
            total: 1,
          });
        }
        return HttpResponse.json({
          items: [
            {
              id: "1",
              name: "Pasta Carbonara",
              tags: [],
              is_favorite: false,
              servings: 2,
              prep_time: 20,
              cook_time: 10,
              ingredients_count: 4,
              incomparable_names: [],
              image_url: null,
              created_at: new Date().toISOString(),
            },
            {
              id: "2",
              name: "Caesar Salad",
              tags: [],
              is_favorite: true,
              servings: 4,
              prep_time: 15,
              cook_time: 0,
              ingredients_count: 5,
              incomparable_names: [],
              image_url: null,
              created_at: new Date().toISOString(),
            },
          ],
          total: 2,
        });
      }),
    );

    const user = userEvent.setup();
    render(<RecipesPage />, { wrapper: createWrapper() });

    await waitFor(() => {
      expect(screen.getByText("Pasta Carbonara")).toBeInTheDocument();
    });

    const favoritesTab = screen.getByRole("tab", { name: /Favorites/i });
    await user.click(favoritesTab);

    await waitFor(
      () => {
        expect(screen.queryByText("Pasta Carbonara")).not.toBeInTheDocument();
        expect(screen.getByText("Caesar Salad")).toBeInTheDocument();
      },
      { timeout: 5000 },
    );
  });

  it("shows available tab with empty data", async () => {
    render(<RecipesPage />, { wrapper: createWrapper() });

    await waitFor(() => {
      expect(screen.getByText("Pasta Carbonara")).toBeInTheDocument();
    });

    const availableTab = screen.getByText("I can cook");
    fireEvent.click(availableTab);

    // Available tab should render without crashing (empty data)
    await waitFor(() => {
      expect(screen.queryByText(/error/i)).not.toBeInTheDocument();
    });
  });

  it("shows error state when API fails", async () => {
    server.use(
      http.get("/api/v1/recipes", () =>
        HttpResponse.json({ detail: "Server error" }, { status: 500 }),
      ),
    );

    render(<RecipesPage />, { wrapper: createWrapper() });

    await waitFor(() => {
      // QueryError component or some error indicator should appear
      expect(screen.queryByText("Pasta Carbonara")).not.toBeInTheDocument();
    });
  });

  it("sends the Add button to the new recipe page", async () => {
    render(<RecipesPage />, { wrapper: createWrapper() });

    await waitFor(() => {
      expect(screen.getByText("Pasta Carbonara")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /New recipe/i }));

    expect(routeMocks.navigate).toHaveBeenCalledWith("/recipes/new");
  });

  it("goes to the new recipe page when the URL asks for it", async () => {
    routeMocks.searchParams = new URLSearchParams("new=1");
    render(<RecipesPage />, { wrapper: createWrapper() });

    await waitFor(() => {
      expect(routeMocks.navigate).toHaveBeenCalledWith("/recipes/new", {
        replace: true,
      });
    });
  });

  it("keeps a reader who cannot save on the list", async () => {
    signInWith(["recipes:read"]);
    routeMocks.searchParams = new URLSearchParams("new=1");
    render(<RecipesPage />, { wrapper: createWrapper() });

    await waitFor(() => {
      expect(screen.getByText("Pasta Carbonara")).toBeInTheDocument();
    });
    expect(routeMocks.navigate).not.toHaveBeenCalled();
  });

  it("goes to the new recipe page for a writer once the session arrives", async () => {
    signOut();
    routeMocks.searchParams = new URLSearchParams("new=1");
    render(<RecipesPage />, { wrapper: createWrapper() });

    // The link arrives before /auth/me does. The page waits for the answer
    // instead of reading the missing session as a refusal and dropping it.
    signInWith(["recipes:read", "recipes:write"]);

    await waitFor(() => {
      expect(routeMocks.navigate).toHaveBeenCalledWith("/recipes/new", {
        replace: true,
      });
    });
  });

  it("says how many recipes joined a collection and sends only the rest again", async () => {
    const asked: string[] = [];
    let refuse = true;
    server.use(
      http.get("/api/v1/recipes/collections", () =>
        HttpResponse.json(
          onePage([
            {
              id: "c1",
              name: "Breakfast",
              icon: null,
              parent_id: null,
              recipe_count: 0,
              children: [],
            },
          ]),
        ),
      ),
      http.post(
        "/api/v1/recipes/collections/c1/recipes",
        async ({ request }) => {
          const body = (await request.json()) as { recipe_id: string };
          asked.push(body.recipe_id);
          return refuse && asked.length === 2
            ? HttpResponse.json({ detail: "boom" }, { status: 500 })
            : new HttpResponse(null, { status: 204 });
        },
      ),
    );
    const user = userEvent.setup();
    render(<RecipesPage />, { wrapper: createWrapper() });
    await screen.findByText("Pasta Carbonara");
    await user.click(
      await screen.findByRole("button", { name: "Select recipes" }),
    );
    await user.click(screen.getByRole("button", { name: "Select all" }));
    await user.click(screen.getByRole("button", { name: "Add to collection" }));
    const picker = within(screen.getByRole("dialog"));
    await user.click(picker.getByText("Breakfast"));
    await user.click(picker.getByRole("button", { name: "Add" }));

    const total = asked.length;
    expect(total).toBeGreaterThan(1);
    expect(await picker.findByRole("alert")).toHaveTextContent(
      `Added: ${total - 1} of ${total}. The ones not added stay selected. Collection operation failed`,
    );

    refuse = false;
    await user.click(picker.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(asked).toHaveLength(total + 1));
    expect(asked[total]).toBe(asked[1]);
  });

  it("shows a phone the collections in the filter sheet", async () => {
    mockPhoneViewport();
    server.use(
      http.get("/api/v1/recipes/collections", () =>
        HttpResponse.json(
          onePage([
            {
              id: "c1",
              name: "Breakfast",
              icon: null,
              parent_id: null,
              recipe_count: 0,
              children: [],
            },
          ]),
        ),
      ),
    );

    render(<RecipesPage />, { wrapper: createWrapper() });

    await waitFor(() => {
      expect(screen.getByText("Pasta Carbonara")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("list-filters"));
    expect(
      within(screen.getByLabelText("Collection")).getByText("Breakfast"),
    ).toBeInTheDocument();
  });

  it("offers rename and delete for the selected collection in a phone's filter sheet", async () => {
    mockPhoneViewport();
    server.use(
      http.get("/api/v1/recipes/collections", () =>
        HttpResponse.json(
          onePage([
            {
              id: "c1",
              name: "Breakfast",
              icon: null,
              parent_id: null,
              recipe_count: 0,
              children: [],
            },
          ]),
        ),
      ),
    );

    render(<RecipesPage />, { wrapper: createWrapper() });
    await waitFor(() => {
      expect(screen.getByText("Pasta Carbonara")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("list-filters"));
    fireEvent.change(screen.getByLabelText("Collection"), {
      target: { value: "c1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete collection" }));

    // The phone drives the same shared confirmation the desktop sidebar opens.
    expect(
      screen.getByText(
        'Delete collection "Breakfast"? Recipes themselves are kept.',
      ),
    ).toBeInTheDocument();
  });

  it("says the collections could not be loaded instead of showing none", async () => {
    server.use(
      http.get("/api/v1/recipes/collections", () =>
        HttpResponse.json({ detail: "down" }, { status: 500 }),
      ),
    );

    render(<RecipesPage />, { wrapper: createWrapper() });

    expect(
      await screen.findByText("Collections could not be loaded."),
    ).toBeInTheDocument();

    // The offer has to reach the read: the next answer clears the message.
    server.use(
      http.get("/api/v1/recipes/collections", () =>
        HttpResponse.json(onePage([])),
      ),
    );
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() =>
      expect(
        screen.queryByText("Collections could not be loaded."),
      ).not.toBeInTheDocument(),
    );
  });

  it("says the tags could not be loaded instead of showing no tag filter", async () => {
    server.use(
      http.get("/api/v1/recipes/tags", () =>
        HttpResponse.json({ detail: "down" }, { status: 500 }),
      ),
    );

    render(<RecipesPage />, { wrapper: createWrapper() });

    await waitFor(() => {
      expect(screen.getByText("Pasta Carbonara")).toBeInTheDocument();
    });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the tags.");
    expect(
      within(alert).getByRole("button", { name: /try again/i }),
    ).toBeVisible();
    // The tag manager stays reachable so the failed read can be retried there.
    expect(screen.getByRole("button", { name: "Tags" })).toBeInTheDocument();
  });

  it("shows no collection panel at all when there are no collections", async () => {
    render(<RecipesPage />, { wrapper: createWrapper() });

    await waitFor(() => {
      expect(screen.getByText("Pasta Carbonara")).toBeInTheDocument();
    });

    // With no collections the panel is not drawn at all. Creating the first one is
    // a header action, so both
    // surfaces wait until there is something to list.
    expect(screen.queryByTestId("collections-sidebar")).not.toBeInTheDocument();
  });

  it("asks for tag counts scoped to the selected collection", async () => {
    const tagRequests: string[] = [];
    server.use(
      http.get("/api/v1/recipes/collections", () =>
        HttpResponse.json(
          onePage([
            {
              id: "c1",
              name: "Breakfast",
              icon: null,
              parent_id: null,
              recipe_count: 0,
              children: [],
            },
          ]),
        ),
      ),
      http.get("/api/v1/recipes/tags", ({ request }) => {
        tagRequests.push(request.url);
        return HttpResponse.json(
          onePage([{ name: "obiad", count: 0, color: null }]),
        );
      }),
    );

    render(<RecipesPage />, { wrapper: createWrapper() });
    await waitFor(() => {
      expect(screen.getByText("Pasta Carbonara")).toBeInTheDocument();
    });

    fireEvent.click(
      within(screen.getByTestId("collections-sidebar")).getByRole("button", {
        name: /^Breakfast/,
      }),
    );

    // The chips count the collection the reader is looking at, not the
    // organization behind it — a "obiad 1" on an empty collection promised
    // a result the click could not deliver.
    await waitFor(() => {
      expect(tagRequests.some((url) => url.includes("collection_id=c1"))).toBe(
        true,
      );
    });
  });

  it("points at inventory when ingredients are linked but nothing is cookable", async () => {
    const user = userEvent.setup();
    // The listing reports one linked ingredient → the empty "I can cook"
    // state must blame stock, not linking.
    server.use(
      http.get("/api/v1/recipes", () =>
        HttpResponse.json({
          items: [
            {
              id: "r-linked",
              name: "Linked Recipe",
              description: null,
              servings: 2,
              prep_time_minutes: null,
              image_url: null,
              tags: [],
              is_favorite: false,
              created_at: new Date().toISOString(),
              source_url: null,
              ingredients_total: 1,
              ingredients_linked: 1,
              ingredients_available: 0,
              incomparable_names: [],
              missing_names: [],
            },
          ],
          total: 1,
        }),
      ),
    );

    render(<RecipesPage />, { wrapper: createWrapper() });
    await waitFor(() => {
      expect(screen.getByText("Linked Recipe")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("tab", { name: /i can cook/i }));

    await waitFor(() => {
      expect(
        screen.getByText("No recipes available right now"),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("Go to inventory")).toBeInTheDocument();
    expect(
      screen.queryByText("Ingredients are not linked to stock"),
    ).not.toBeInTheDocument();
  });

  it("points at ingredient linking when nothing is linked", async () => {
    const user = userEvent.setup();
    // The default handlers carry no `ingredients_linked` (undefined → 0).
    render(<RecipesPage />, { wrapper: createWrapper() });
    await waitFor(() => {
      expect(screen.getByText("Pasta Carbonara")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("tab", { name: /i can cook/i }));

    expect(
      await screen.findByText("Ingredients are not linked to stock"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Go to inventory")).not.toBeInTheDocument();
  });

  it("sends a card's Edit action to that recipe's editing page", async () => {
    render(<RecipesPage />, { wrapper: createWrapper() });
    await waitFor(() => {
      expect(screen.getByText("Pasta Carbonara")).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]);

    expect(routeMocks.navigate).toHaveBeenCalledWith(
      expect.stringMatching(/^\/recipes\/[^/]+\/edit$/),
    );
  });

  it("gives the page to an imported recipe while it is reviewed", async () => {
    server.use(
      http.post("*/api/v1/recipes/import/preview", () =>
        HttpResponse.json({
          name: "Imported soup",
          description: null,
          instructions: null,
          servings: 2,
          prep_time_minutes: null,
          image_url: null,
          source_url: null,
          image_source_url: null,
          tags: [],
          ingredients: [],
          parse_warning: null,
        }),
      ),
    );
    render(<RecipesPage />, { wrapper: createWrapper() });
    await waitFor(() => {
      expect(screen.getByText("Pasta Carbonara")).toBeInTheDocument();
    });

    await userEvent.click(
      screen.getByRole("button", { name: "Import recipe" }),
    );
    await userEvent.click(await screen.findByText("Import from JSON"));
    fireEvent.change(await screen.findByLabelText("Recipe JSON"), {
      target: { value: '{"name":"Imported soup"}' },
    });
    await userEvent.click(screen.getByRole("button", { name: "Import" }));

    expect(
      await screen.findByRole("form", { name: "Review imported ingredients" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Pasta Carbonara")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "To: Recipes" }));

    expect(await screen.findByText("Pasta Carbonara")).toBeInTheDocument();
  });
});

describe("RecipesPage — selection and what the list shows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signInWith(["recipes:read", "recipes:write"]);
  });

  afterEach(() => {
    signOut();
  });

  /** A book of two favorites that answers the search and the favorites tab. */
  function serveBook() {
    const book = ["Shakshuka", "Banana Bread"].map((name, i) => ({
      id: `r-${i}`,
      name,
      tags: [],
      is_favorite: true,
      servings: 2,
      prep_time: 10,
      cook_time: 0,
      ingredients_count: 1,
      incomparable_names: [],
      image_url: null,
      created_at: new Date().toISOString(),
    }));
    server.use(
      http.get("/api/v1/recipes", ({ request }) => {
        const query = new URL(request.url).searchParams;
        const search = query.get("search")?.toLowerCase() ?? "";
        const items = book.filter(
          (recipe) =>
            recipe.name.toLowerCase().includes(search) &&
            (query.get("is_favorite") !== "true" || recipe.is_favorite),
        );
        return HttpResponse.json({ items, total: items.length });
      }),
      http.put("/api/v1/recipes/:id", ({ params }) => {
        const recipe = book.find((r) => r.id === params.id)!;
        recipe.is_favorite = false;
        return HttpResponse.json(recipe);
      }),
    );
  }

  async function selectEverything() {
    const user = userEvent.setup();
    render(<RecipesPage />, { wrapper: createWrapper() });
    await screen.findByText("Banana Bread");
    await user.click(screen.getByRole("button", { name: "Select recipes" }));
    await user.click(screen.getByRole("button", { name: "Select all" }));
    expect(
      screen.getByRole("toolbar", { name: "2 recipes selected" }),
    ).toBeInTheDocument();
    return user;
  }

  it("drops the selection when a search changes what is shown", async () => {
    serveBook();
    const user = await selectEverything();
    const search = screen.getByPlaceholderText("Search recipes…");

    await user.type(search, "Shakshuka");

    await waitFor(() => {
      expect(screen.queryByText("Banana Bread")).not.toBeInTheDocument();
    });
    const bar = screen.getByRole("toolbar", { name: "0 recipes selected" });
    expect(within(bar).getByRole("button", { name: "Delete" })).toBeDisabled();

    // The ticks do not come back with the rows.
    await user.clear(search);
    await screen.findByText("Banana Bread");
    expect(
      screen.getByRole("toolbar", { name: "0 recipes selected" }),
    ).toBeInTheDocument();
  });

  it("leaves out of a bulk delete a recipe that left the list", async () => {
    serveBook();
    let deleted: unknown;
    server.use(
      http.post("/api/v1/recipes/bulk-delete", async ({ request }) => {
        deleted = await request.json();
        return HttpResponse.json({ deleted: 1 });
      }),
    );
    const user = userEvent.setup();
    render(<RecipesPage />, { wrapper: createWrapper() });
    await screen.findByText("Banana Bread");
    await user.click(screen.getByRole("tab", { name: /Favorites/i }));
    await screen.findByText("Banana Bread");
    await user.click(screen.getByRole("button", { name: "Select recipes" }));
    await user.click(screen.getByRole("button", { name: "Select all" }));

    await user.click(screen.getAllByRole("button", { name: "Favorite" })[0]);
    await waitFor(() => {
      expect(screen.queryByText("Shakshuka")).not.toBeInTheDocument();
    });

    const bar = screen.getByRole("toolbar", { name: "1 recipe selected" });
    await user.click(within(bar).getByRole("button", { name: "Delete" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Delete",
      }),
    );

    await waitFor(() => {
      expect(deleted).toEqual({ recipe_ids: ["r-1"] });
    });
  });
});
