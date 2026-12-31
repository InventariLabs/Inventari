import "@/modules/shopping_lists/module";
import "@/modules/sales/module";
import "@/modules/vision/module";
import "@/modules/webhooks/module";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { BrowserRouter, MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import AppStore from "./AppStore";
import { server } from "@/test/mocks/server";
import { http, HttpResponse } from "msw";
import { withLanguage, tFor } from "@/test/mocks/i18n";
import { toast } from "sonner";
import * as modulesCtx from "@/contexts/ModulesContext";
import { onePage } from "@/test/mocks/page";
import { mockPhoneViewport } from "@/test/viewport";

// Admin: AppStore redirects non-admins away before rendering anything.
const mockAuthState = {
  user: { role: "admin", is_superuser: false },
  isAuthenticated: true,
  isLoading: false,
};
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

vi.mock("@/store/authStore", () => ({
  useAuthStore: (selector?: (s: typeof mockAuthState) => unknown) =>
    selector ? selector(mockAuthState) : mockAuthState,
}));

const Wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    <BrowserRouter>{children}</BrowserRouter>
  </QueryClientProvider>
);

describe("AppStore search", () => {
  beforeEach(() => {
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: [],
      isModuleEnabled: () => false,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage([
            {
              name: "maker",
              display_name: "Maker",
              description:
                "Bill of Materials, production runs and cost rollup for makers and micro-manufacturers.",
              icon: "factory",
              requires: [],
              version: "1.0.0",
              requires_api_key: false,
            },
          ]),
        ),
      ),
    );
  });

  it("makes every module tile a second-level heading", async () => {
    render(<AppStore />, { wrapper: Wrapper });

    // The tiles are h2 under the shell's h1, so no heading level is skipped and
    // the tree reads as complete.
    expect(
      (await screen.findAllByRole("heading", { level: 2 })).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole("heading", { level: 3 })).toBeNull();
  });

  it("finds a module by its translated name and by its technical name", async () => {
    await withLanguage("pl", async () => {
      render(<AppStore />, { wrapper: Wrapper });
      // The tile shows the Polish name from modules.json.
      expect(await screen.findByText("Produkcja")).toBeInTheDocument();

      const search = screen.getByPlaceholderText(
        tFor("common")("appStore.searchPlaceholder"),
      );

      // Translated label is searchable.
      fireEvent.change(search, { target: { value: "produkcja" } });
      expect(screen.getByText("Produkcja")).toBeInTheDocument();

      // Technical name stays searchable on purpose.
      fireEvent.change(search, { target: { value: "maker" } });
      expect(screen.getByText("Produkcja")).toBeInTheDocument();

      // A non-matching query filters the tile out.
      fireEvent.change(search, { target: { value: "zzzz" } });
      expect(screen.queryByText("Produkcja")).not.toBeInTheDocument();
    });
  });
});

describe("AppStore card status", () => {
  beforeEach(() => {
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: [],
      isModuleEnabled: () => false,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage([
            {
              name: "webhooks",
              display_name: "Webhooks",
              description: "Sends events outward.",
              icon: "webhook",
              requires: [],
              version: "1.0.0",
              requires_api_key: false,
              module_type: "core",
              capabilities: ["database", "network"],
            },
          ]),
        ),
      ),
    );
  });

  it("says on the card that a module is switched off", async () => {
    await withLanguage("en", async () => {
      render(<AppStore />, { wrapper: Wrapper });

      expect(await screen.findByText("Webhooks")).toBeInTheDocument();
      // Switching off puts a state of its own on the card, and the button label
      // reads the same on every card.
      expect(screen.getAllByText("Disabled").length).toBeGreaterThan(0);
    });
  });
});

describe("AppStore trust badges", () => {
  beforeEach(() => {
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: [],
      isModuleEnabled: () => false,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage([
            {
              name: "webhooks",
              display_name: "Webhooks",
              description: "Sends events outward.",
              icon: "webhook",
              requires: [],
              version: "1.0.0",
              requires_api_key: false,
              module_type: "core",
              is_always_on: true,
              capabilities: ["database", "network"],
            },
            {
              name: "api_keys",
              display_name: "API Keys",
              description: "Access tokens for scripts.",
              icon: "key",
              requires: [],
              version: "1.0.0",
              requires_api_key: false,
              module_type: "core",
              capabilities: ["database"],
            },
            {
              name: "integrator",
              display_name: "Integrator",
              description: "An outside module.",
              icon: "box",
              requires: [],
              version: "0.1.0",
              requires_api_key: false,
              module_type: "community",
              capabilities: [],
            },
          ]),
        ),
      ),
    );
  });

  it("badges every trust level, the base level included", async () => {
    await withLanguage("en", async () => {
      render(<AppStore />, { wrapper: Wrapper });

      expect(await screen.findByText("Webhooks")).toBeInTheDocument();
      // `community` is the base level and still draws its badge: the row
      // carries badges unrelated to trust beside it, so a card without a
      // trust badge reads as a badge that failed to load, not as a level.
      expect(screen.getByText("Core")).toBeInTheDocument();
      expect(screen.getByText("Community")).toBeInTheDocument();
    });
  });

  it("gives an always-on module one status badge, saying so", async () => {
    // Two badges, "Enabled" and "Always on", wrapped the second onto a line
    // of its own, out of step with the status on the neighbouring cards.
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["webhooks"],
      isModuleEnabled: (name: string) => name === "webhooks",
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    await withLanguage("en", async () => {
      render(<AppStore />, { wrapper: Wrapper });

      expect(await screen.findByText("Always on")).toBeInTheDocument();
      expect(screen.queryByText("Enabled")).not.toBeInTheDocument();
    });
  });

  it("draws Deactivate as a button on the tinted card of a module that is on", async () => {
    // The raised fill all but vanished on that tint: the word sat on the card
    // like plain text beside a solid Activate on the cards that are off.
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["api_keys"],
      isModuleEnabled: (name: string) => name === "api_keys",
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    render(<AppStore />, { wrapper: Wrapper });

    const deactivate = await screen.findByRole("button", {
      name: /^Deactivate /,
    });
    expect(deactivate).toHaveClass("border", "border-border");
  });

  it("does not badge a module Core while it can be switched off", async () => {
    await withLanguage("en", async () => {
      render(<AppStore />, { wrapper: Wrapper });

      // "Core" means always on everywhere else on the page: only the card
      // that is always on wears it, the switchable one is Official.
      const switchable = (await screen.findByText("API Keys")).closest(
        "div[class*='flex']",
      )?.parentElement as HTMLElement;
      expect(within(switchable).getByText("Official")).toBeInTheDocument();
      expect(within(switchable).queryByText("Core")).toBeNull();
      expect(screen.getAllByText("Core")).toHaveLength(1);
    });
  });
});

describe("AppStore refusals", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["maker"],
      isModuleEnabled: (name: string) => name === "maker",
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage([
            {
              name: "maker",
              display_name: "Maker",
              description: "Production runs.",
              icon: "factory",
              requires: [],
              version: "1.0.0",
              requires_api_key: false,
            },
          ]),
        ),
      ),
    );
  });

  it("repeats the server's reason instead of a generic sentence", async () => {
    // The empty `catch` swallowed "Module 'printing' is always enabled and
    // cannot be turned off" and printed "update failed" — so the reader kept
    // pressing a button that could not work.
    server.use(
      http.post("/api/v1/modules/toggle", () =>
        HttpResponse.json(
          {
            detail: {
              code: "FORBIDDEN",
              message:
                "Module 'maker' is always enabled and cannot be turned off.",
            },
          },
          { status: 403 },
        ),
      ),
    );

    await withLanguage("pl", async () => {
      render(<AppStore />, { wrapper: Wrapper });
      const tile = await screen.findByText("Produkcja");
      const card = tile.closest("div[class*='rounded']") ?? tile.parentElement!;
      const toggle = card.querySelector("button");
      fireEvent.click(toggle!);

      // Every switch-off asks first; the refusal waits behind the answer.
      const dialog = await screen.findByRole("alertdialog");
      fireEvent.click(
        within(dialog).getByRole("button", { name: /dezaktywuj/i }),
      );

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "Module 'maker' is always enabled and cannot be turned off.",
        ),
      );
    });
  });
});

describe("AppStore switching off", () => {
  it("warns that every assistant is cut off before the MCP server goes off", async () => {
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["mcp_server"],
      isModuleEnabled: (name: string) => name === "mcp_server",
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage([
            {
              name: "mcp_server",
              display_name: "MCP Server",
              description: "Model Context Protocol.",
              icon: "server",
              category: "integrations",
              requires: [],
              version: "0.3.0",
              requires_api_key: false,
            },
          ]),
        ),
      ),
    );
    render(<AppStore />, { wrapper: Wrapper });

    fireEvent.click(
      await screen.findByRole("button", { name: "Deactivate MCP Server" }),
    );

    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      /Every assistant connected with an API key loses access immediately/,
    );
  });
});

describe("AppStore order", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user = { role: "admin", is_superuser: false };
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: [],
      isModuleEnabled: () => false,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage(
            ["maker", "warehouse"].map((name) => ({
              name,
              display_name: name,
              description: "x",
              icon: "box",
              category: "business",
              requires: [],
              version: "1.0.0",
              requires_api_key: false,
            })),
          ),
        ),
      ),
    );
  });

  it("lists the modules by the names the reader's language shows", async () => {
    await withLanguage("pl", async () => {
      render(<AppStore />, { wrapper: Wrapper });
      const mt = tFor("modules");
      const production = await screen.findByText(mt("modules.maker.name"));
      const warehouse = screen.getByText(mt("modules.warehouse.name"));

      // "Magazyn" comes before "Produkcja", whatever order the server sent.
      expect(
        warehouse.compareDocumentPosition(production) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });
  });
});

describe("AppStore taxonomy", () => {
  const t = tFor("common");

  function withCatalog(modules: Record<string, unknown>[]) {
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(onePage(modules)),
      ),
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user = { role: "admin", is_superuser: false };
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["stats"],
      isModuleEnabled: (name: string) => name === "stats",
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
  });

  const statsModule = {
    name: "stats",
    display_name: "Statistics",
    description: "Consumption analysis.",
    icon: "bar-chart-3",
    category: "analytics",
    requires: [],
    version: "1.0.0",
    requires_api_key: false,
    is_always_on: true,
  };

  const visionModule = {
    name: "vision",
    display_name: "Photo Recognition",
    description: "Recognise products from photos.",
    icon: "camera",
    category: "integrations",
    requires: [],
    version: "1.0.0",
    requires_api_key: true,
    degraded: true,
    degraded_parts: ["startup"],
  };

  // The filter set renders twice — a scrolling row on a phone, a sidebar
  // from `lg:` up — so a filter is two buttons with one name.
  const filters = (name: string) => screen.queryAllByRole("button", { name });
  const findFilter = async (name: string) =>
    (await screen.findAllByRole("button", { name }))[0];

  it("offers only the categories something is in", async () => {
    // Eight filters, three of which matched nothing: Core, Analytics and
    // System all answered "No modules found" — the sentence a failed search
    // gets — because the category came off the launcher tile and six modules
    // have none.
    withCatalog([statsModule, visionModule]);
    render(<AppStore />, { wrapper: Wrapper });

    expect(
      await findFilter(t("appStore.categoryAnalytics")),
    ).toBeInTheDocument();
    expect(filters(t("appStore.categoryIntegrations"))).not.toHaveLength(0);
    expect(filters(t("appStore.categoryCore"))).toHaveLength(0);
    expect(filters(t("appStore.categorySystem"))).toHaveLength(0);
  });

  it("says which filter is the chosen one", async () => {
    // The chosen filter is named by more than its background colour.
    withCatalog([statsModule, visionModule]);
    render(<AppStore />, { wrapper: Wrapper });

    const analytics = await findFilter(t("appStore.categoryAnalytics"));
    expect(analytics).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(analytics);
    expect(analytics).toHaveAttribute("aria-pressed", "true");
  });

  it("groups a module by the category the API sends", async () => {
    withCatalog([statsModule, visionModule]);
    render(<AppStore />, { wrapper: Wrapper });

    fireEvent.click(await findFilter(t("appStore.categoryAnalytics")));

    expect(screen.getByText("Statistics")).toBeInTheDocument();
    expect(screen.queryByText("Photo Recognition")).not.toBeInTheDocument();
  });

  it("names the module on its switch, so fourteen cards are not fourteen identical buttons", async () => {
    withCatalog([
      statsModule,
      {
        ...statsModule,
        name: "other",
        display_name: "Other",
        is_always_on: false,
      },
    ]);
    render(<AppStore />, { wrapper: Wrapper });

    expect(
      await screen.findByRole("button", { name: /^(De)?[Aa]ctivate Other$/ }),
    ).toBeInTheDocument();
  });

  it("does not offer to switch off a module the server will not switch off", async () => {
    // `Statistics` and `Label Printing` had a Deactivate button that could
    // only ever come back 403, because "required" was read off the launcher
    // tile rather than from `is_always_on`.
    withCatalog([statsModule]);
    render(<AppStore />, { wrapper: Wrapper });

    expect(await screen.findByText("Statistics")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Deactivate/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(t("appStore.alwaysOnHint"))).toBeInTheDocument();
  });

  it("names the part that did not start to the reader who can act on it", async () => {
    // `nutrition` comes back `degraded: true` and its card looked like every
    // other one. The server names the failed step only to an administrator.
    withCatalog([visionModule]);
    render(<AppStore />, { wrapper: Wrapper });

    expect(
      await screen.findByText(
        t("appStore.degradedHintAdmin", {
          parts: t("appStore.degradedPartStartup"),
        }),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(t("appStore.needsApiKeyHint"))).toBeInTheDocument();
  });

  it("keeps the general warning when the server withholds the part", async () => {
    // A reader who cannot act on a technical step gets the general sentence,
    // not an empty "did not start: " line.
    withCatalog([{ ...visionModule, degraded_parts: [] }]);
    render(<AppStore />, { wrapper: Wrapper });

    expect(
      await screen.findByText(t("appStore.degradedHint")),
    ).toBeInTheDocument();
  });

  const nutritionWith = (degraded_parts: string[]) => ({
    ...visionModule,
    name: "nutrition",
    display_name: "Nutrition Info",
    degraded_parts,
  });
  const mt = tFor("modules");
  const advice = t("appStore.degradedAdvice");

  it.each([
    // A failed startup leaves the product tables unmade, so only the barcode
    // lookup goes; reading a label still works.
    [["startup"], mt("modules.nutrition.degradedHintByPart.startup")],
    // The scan provider and the label fields are what contributions add.
    [
      ["contributions"],
      mt("modules.nutrition.degradedHintByPart.contributions"),
    ],
    // Both steps: the module's own sentence once, not the barcode twice.
    [["startup", "contributions"], mt("modules.nutrition.degradedHint")],
    // A reader the steps are withheld from gets the module's own sentence.
    [[], mt("modules.nutrition.degradedHint")],
  ])(
    "says what a limited Nutrition stops doing when %j did not start",
    async (degraded_parts, hint) => {
      withCatalog([nutritionWith(degraded_parts)]);
      render(<AppStore />, { wrapper: Wrapper });

      expect(await screen.findByText(`${hint} ${advice}`)).toBeInTheDocument();
      expect(
        screen.queryByText(/Did not start|Part of this module/),
      ).not.toBeInTheDocument();
    },
  );

  it("tells a startup failure apart from a label that cannot be read", async () => {
    withCatalog([nutritionWith(["startup"])]);
    render(<AppStore />, { wrapper: Wrapper });

    expect(await screen.findByText(/Scanning a barcode/)).toBeInTheDocument();
    expect(screen.queryByText(/label/)).not.toBeInTheDocument();
  });

  it("names a failed step the module says nothing about", async () => {
    // Nutrition says what startup and contributions take away; its screens
    // it does not, so an administrator is told which step failed.
    withCatalog([nutritionWith(["startup", "routes"])]);
    render(<AppStore />, { wrapper: Wrapper });

    expect(
      await screen.findByText(
        `${mt("modules.nutrition.degradedHintByPart.startup")} ${t(
          "appStore.degradedHintAdmin",
          { parts: t("appStore.degradedPartRoutes") },
        )}`,
      ),
    ).toBeInTheDocument();
  });

  it("says it in the reader's language", async () => {
    await withLanguage("pl", async () => {
      withCatalog([nutritionWith(["startup"])]);
      render(<AppStore />, { wrapper: Wrapper });

      expect(
        await screen.findByText(/^Zeskanowanie kodu kreskowego może nie/),
      ).toBeInTheDocument();
    });
  });
});

describe("AppStore optional companions", () => {
  const t = tFor("common");
  const mt = tFor("modules");

  // recipes integrates with shopping_lists without depending on it — the one
  // soft edge the platform declares.
  const shoppingListsModule = {
    name: "shopping_lists",
    display_name: "Shopping Lists",
    description: "Shopping lists.",
    icon: "list",
    category: "business",
    requires: [],
    version: "1.0.0",
    requires_api_key: false,
  };

  const recipesModule = {
    name: "recipes",
    display_name: "Recipes",
    description: "Recipe management.",
    icon: "chef-hat",
    category: "business",
    requires: [],
    optional_requires: ["shopping_lists"],
    version: "1.0.0",
    requires_api_key: false,
  };

  const hintWith = (names: string) =>
    t("appStore.optionalCompanionsHint", { names });

  function withEnabled(enabled: string[]) {
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: enabled,
      isModuleEnabled: (name: string) => enabled.includes(name),
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(onePage([recipesModule, shoppingListsModule])),
      ),
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user = { role: "admin", is_superuser: false };
  });

  it("names the switched-off companion before the decision", async () => {
    withEnabled([]);
    render(<AppStore />, { wrapper: Wrapper });

    expect(
      await screen.findByText(hintWith(mt("modules.shopping_lists.name"))),
    ).toBeInTheDocument();
  });

  it("says nothing when the companion is already on", async () => {
    withEnabled(["shopping_lists"]);
    render(<AppStore />, { wrapper: Wrapper });

    await screen.findByText(mt("modules.recipes.name"));
    expect(
      screen.queryByText(hintWith(mt("modules.shopping_lists.name"))),
    ).not.toBeInTheDocument();
  });

  it("says the same of a module that is on as of one that is off", async () => {
    // The module works without its companion either way: a second sentence
    // calling the integration unavailable would contradict the first.
    withEnabled(["recipes"]);
    render(<AppStore />, { wrapper: Wrapper });

    expect(
      await screen.findByText(hintWith(mt("modules.shopping_lists.name"))),
    ).toBeInTheDocument();
    expect(screen.queryByText(/unavailable/i)).not.toBeInTheDocument();
  });

  it("lists several switched-off companions without agreeing with them", async () => {
    // The hint holds a list of names; a verb or pronoun agreeing with it is
    // wrong as soon as there are two ("Approvals, Purchase Orders is …").
    const stub = (name: string, extra = {}) => ({
      name,
      display_name: name,
      description: "x",
      icon: "box",
      category: "business",
      requires: [],
      version: "1.0.0",
      requires_api_key: false,
      ...extra,
    });
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["warehouse"],
      isModuleEnabled: (name: string) => name === "warehouse",
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage([
            stub("warehouse", {
              optional_requires: ["approvals", "purchase_orders"],
            }),
            stub("approvals"),
            stub("purchase_orders"),
          ]),
        ),
      ),
    );
    render(<AppStore />, { wrapper: Wrapper });

    const names = `${mt("modules.approvals.name")}, ${mt("modules.purchase_orders.name")}`;
    const hint = hintWith(names);
    expect(await screen.findByText(hint)).toBeInTheDocument();
    // No verb or pronoun agrees with the names, which may be two.
    expect(hint).not.toMatch(/\{\{|\bis not\b|\bwith it\b/);
  });

  it("says nothing on a module that is on when its companion is on too", async () => {
    withEnabled(["recipes", "shopping_lists"]);
    render(<AppStore />, { wrapper: Wrapper });

    await screen.findByText(mt("modules.recipes.name"));
    expect(
      screen.queryByText(hintWith(mt("modules.shopping_lists.name"))),
    ).not.toBeInTheDocument();
  });

  it("says nothing for a module that declares no companions", async () => {
    withEnabled([]);
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(onePage([shoppingListsModule])),
      ),
    );
    render(<AppStore />, { wrapper: Wrapper });

    await screen.findByText(mt("modules.shopping_lists.name"));
    expect(
      screen.queryByText(hintWith(mt("modules.shopping_lists.name"))),
    ).not.toBeInTheDocument();
  });
});

describe("AppStore required modules", () => {
  const t = tFor("common");
  const mt = tFor("modules");

  // purchase_orders cannot be switched on without the warehouse: a hard
  // requirement, where a companion (above) is a soft one.
  const warehouseModule = {
    name: "warehouse",
    display_name: "Warehouse",
    description: "Receive and issue goods.",
    icon: "warehouse",
    category: "business",
    requires: [],
    version: "1.0.0",
    requires_api_key: false,
  };
  const purchaseOrdersModule = {
    name: "purchase_orders",
    display_name: "Purchase Orders",
    description: "Order from suppliers.",
    icon: "shopping-cart",
    category: "business",
    requires: ["warehouse"],
    version: "1.0.0",
    requires_api_key: false,
  };

  const requiresWith = (names: string) => t("appStore.requiresHint", { names });

  let toggled: { module_name: string; enabled: boolean }[];

  function withEnabled(
    enabled: string[],
    offered = [purchaseOrdersModule, warehouseModule],
  ) {
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: enabled,
      isModuleEnabled: (name: string) => enabled.includes(name),
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    toggled = [];
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(onePage(offered)),
      ),
      http.get("/api/v1/modules/:name/enable-preview", () =>
        HttpResponse.json({ resumes: 0 }),
      ),
      http.post("/api/v1/modules/toggle", async ({ request }) => {
        toggled.push((await request.json()) as (typeof toggled)[number]);
        return HttpResponse.json({ success: true, enabled_modules: enabled });
      }),
    );
  }

  async function pressActivate(name: string) {
    fireEvent.click(
      await screen.findByRole("button", { name: `Activate ${name}` }),
    );
    return screen.findByRole("alertdialog");
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user = { role: "admin", is_superuser: false };
  });

  it("names the switched-off requirement on the card, before the press", async () => {
    // The card said nothing, and the press answered "Module 'warehouse' must
    // be enabled first." — the slug of a card the store titles otherwise.
    withEnabled([]);
    await withLanguage("pl", async () => {
      render(<AppStore />, { wrapper: Wrapper });

      // "Magazyn": the card's own name for it, in the reader's language.
      const hint = await screen.findByText(
        requiresWith(mt("modules.warehouse.name")),
      );
      expect(hint).toBeInTheDocument();
      // Beside the button that cannot work without it, not only in a toast
      // after the press and not only somewhere above in a tall card.
      const card = hint.closest("div[class*='rounded']")!;
      expect(hint.parentElement).toContainElement(
        within(card as HTMLElement).getByRole("button", {
          name: /^Aktywuj /,
        }),
      );
      expect(screen.queryByText(/warehouse/)).not.toBeInTheDocument();
    });
  });

  it("offers to switch on what is missing, and waits for the answer", async () => {
    withEnabled([]);
    render(<AppStore />, { wrapper: Wrapper });

    const dialog = await pressActivate(mt("modules.purchase_orders.name"));
    expect(dialog).toHaveTextContent(
      t("appStore.requiresConfirm", {
        name: mt("modules.purchase_orders.name"),
        names: mt("modules.warehouse.name"),
      }),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: t("actions.cancel") }),
    );

    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(toggled).toEqual([]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("switches the whole chain on, what is needed first", async () => {
    // The warehouse needs something itself, which the card of purchase orders
    // never lists.
    const partnersModule = {
      ...warehouseModule,
      name: "partners",
      display_name: "Partners",
    };
    withEnabled(
      [],
      [
        purchaseOrdersModule,
        { ...warehouseModule, requires: ["partners"] },
        partnersModule,
      ],
    );
    render(<AppStore />, { wrapper: Wrapper });

    const dialog = await pressActivate(mt("modules.purchase_orders.name"));
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: t("appStore.requiresConfirmAction"),
      }),
    );

    await waitFor(() =>
      expect(toggled).toEqual(
        ["partners", "warehouse", "purchase_orders"].map((module_name) => ({
          module_name,
          enabled: true,
        })),
      ),
    );
  });

  it("looks past a requirement that is on for what that one misses", async () => {
    const partnersModule = {
      ...warehouseModule,
      name: "partners",
      display_name: "Partners",
    };
    withEnabled(
      ["warehouse"],
      [
        purchaseOrdersModule,
        { ...warehouseModule, requires: ["partners"] },
        partnersModule,
      ],
    );
    render(<AppStore />, { wrapper: Wrapper });

    const dialog = await pressActivate(mt("modules.purchase_orders.name"));
    expect(dialog).toHaveTextContent(
      t("appStore.requiresConfirm", {
        name: mt("modules.purchase_orders.name"),
        names: mt("modules.partners.name"),
      }),
    );
  });

  it("stops at a refusal and says it", async () => {
    withEnabled([]);
    server.use(
      http.post("/api/v1/modules/toggle", () => {
        toggled.push({ module_name: "warehouse", enabled: true });
        return HttpResponse.json({ detail: "Not today." }, { status: 400 });
      }),
    );
    render(<AppStore />, { wrapper: Wrapper });

    const dialog = await pressActivate(mt("modules.purchase_orders.name"));
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: t("appStore.requiresConfirmAction"),
      }),
    );

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Not today."));
    expect(toggled).toHaveLength(1);
  });

  it("says nothing once the requirement is on", async () => {
    withEnabled(["warehouse"]);
    render(<AppStore />, { wrapper: Wrapper });

    await screen.findByText(mt("modules.purchase_orders.name"));
    expect(
      screen.queryByText(requiresWith(mt("modules.warehouse.name"))),
    ).not.toBeInTheDocument();
  });
});

describe("AppStore link to the level above", () => {
  it.each([
    [null, "/launcher"],
    ["warehouse", "/"],
  ])("with focus on %s leads to %s", async (focusModule, home) => {
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: [],
      isModuleEnabled: () => false,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule,
      hiddenModules: [],
    });

    render(<AppStore />, { wrapper: Wrapper });

    // "/" only redirects where no module has the focus, so it is not a level.
    expect(await screen.findByRole("link", { name: "Back" })).toHaveAttribute(
      "href",
      home,
    );
  });
});

describe("AppStore access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: [],
      isModuleEnabled: () => false,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
  });

  it("tells a member why, instead of bouncing them to the launcher", async () => {
    // `navigate("/", { replace: true })` inside an effect: the address changed
    // and nothing was said, so the reader had no idea the store even refused.
    mockAuthState.user = { role: "manager", is_superuser: false };

    render(<AppStore />, { wrapper: Wrapper });

    expect(
      await screen.findByText(/needs the permission “Administration”/),
    ).toBeInTheDocument();

    mockAuthState.user = { role: "admin", is_superuser: false };
  });
});

describe("AppStore — arriving from somewhere that named a module", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user = { role: "admin", is_superuser: false };
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: [],
      isModuleEnabled: () => false,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage([
            {
              name: "partners",
              display_name: "Partners",
              description: "Suppliers and customers.",
              icon: "building-2",
              category: "business",
              requires: [],
              version: "1.0.0",
              requires_api_key: false,
            },
            {
              name: "maker",
              display_name: "Maker",
              description: "Production runs.",
              icon: "factory",
              category: "business",
              requires: [],
              version: "1.0.0",
              requires_api_key: false,
            },
          ]),
        ),
      ),
    );
  });

  it("opens on the module the link named instead of on all sixteen", async () => {
    // "Enable the Partners module" lands on a page that names Partners, so the
    // reader does not have to find it among the tiles.
    render(
      <MemoryRouter initialEntries={["/apps?module=partners"]}>
        <AppStore />
      </MemoryRouter>,
      {
        wrapper: ({ children }: { children: React.ReactNode }) => (
          <QueryClientProvider
            client={
              new QueryClient({ defaultOptions: { queries: { retry: false } } })
            }
          >
            {children}
          </QueryClientProvider>
        ),
      },
    );

    expect(await screen.findByText("Partners")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText("Maker")).not.toBeInTheDocument(),
    );
  });
});

describe("AppStore on a phone", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user = { role: "admin", is_superuser: false };
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["partners"],
      isModuleEnabled: (name: string) => name === "partners",
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    const module = (name: string, display_name: string, category: string) => ({
      name,
      display_name,
      description: `About ${display_name}.`,
      icon: "factory",
      category,
      requires: [],
      version: "1.0.0",
      requires_api_key: false,
    });
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage([
            module("partners", "Partners", "business"),
            module("maker", "Maker", "business"),
            module("recipes", "Recipes", "analytics"),
          ]),
        ),
      ),
    );
    mockPhoneViewport();
  });

  const renderAt = (url: string) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[url]}>
          <AppStore />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  const names = () =>
    screen
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);

  it("lists the modules as rows, and holds the switch in the opened one", async () => {
    renderAt("/apps");

    const row = await screen.findByRole("button", { name: "Production" });
    expect(names()).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /^Activate/ })).toBeNull();

    fireEvent.click(row);
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /^Activate/ })).toBeVisible();
  });

  it("narrows by a chip and by the category in the sheet, together", async () => {
    renderAt("/apps");
    await screen.findByRole("button", { name: "Production" });

    fireEvent.click(screen.getByRole("button", { name: "Available" }));
    expect(names()).toEqual(["Production", "Recipes"]);

    fireEvent.click(screen.getByTestId("list-filters"));
    const sheet = within(await screen.findByRole("dialog"));
    fireEvent.change(sheet.getByRole("combobox"), {
      target: { value: "analytics" },
    });
    expect(screen.getByTestId("list-filters")).toHaveTextContent("1");
    fireEvent.click(sheet.getByRole("button", { name: "Show" }));
    await waitFor(() => expect(names()).toEqual(["Recipes"]));
  });

  it("opens the row of the module the link named", async () => {
    renderAt("/apps?module=partners");
    expect(
      await screen.findByRole("button", { name: "Partners" }),
    ).toHaveAttribute("aria-expanded", "true");
  });
});

describe("AppStore — who vouches for the author line", () => {
  /**
   * The author and the licence come off the package's own module.yaml. A
   * verified signature covers that file, so it turns them into something a
   * key stands behind; without one they are the package's own words, and
   * the card has to say which it is showing.
   */
  const pkg = (extra: Record<string, unknown>) => ({
    name: "maker",
    display_name: "Maker",
    description: "Bill of materials and production runs.",
    icon: "factory",
    requires: [],
    version: "1.0.0",
    requires_api_key: false,
    author: "Jan Kowalski",
    license: "MIT",
    ...extra,
  });

  beforeEach(() => {
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: [],
      isModuleEnabled: () => false,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
  });

  it("names the key when the install verified a signature", async () => {
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage([
            pkg({
              signature_status: "verified",
              signed_by: "publisher-1",
              signature_authority: "operator",
            }),
          ]),
        ),
      ),
    );

    render(<AppStore />, { wrapper: Wrapper });

    expect(await screen.findByText(/publisher-1/)).toBeInTheDocument();
    expect(screen.getByText(/Jan Kowalski/)).toBeInTheDocument();
    expect(
      screen.queryByText(tFor("common")("appStore.certified")),
    ).not.toBeInTheDocument();
  });

  it("calls a module certified when an Inventari key signed it", async () => {
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage([
            pkg({
              signature_status: "verified",
              signed_by: "inventari-test",
              signature_authority: "inventari",
            }),
          ]),
        ),
      ),
    );

    render(<AppStore />, { wrapper: Wrapper });

    expect(
      await screen.findByText(tFor("common")("appStore.certified")),
    ).toBeInTheDocument();
  });

  it("names the withdrawn key instead of calling the module certified", async () => {
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage([
            pkg({
              signature_status: "verified",
              signed_by: "inventari-test",
              signature_authority: "inventari_withdrawn",
            }),
          ]),
        ),
      ),
    );

    render(<AppStore />, { wrapper: Wrapper });

    expect(
      await screen.findByText(
        tFor("common")("appStore.certificationWithdrawn", {
          key: "inventari-test",
        }),
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(tFor("common")("appStore.certified")),
    ).not.toBeInTheDocument();
  });

  it("marks the identity as the package's own when nobody signed it", async () => {
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(onePage([pkg({ signature_status: "unsigned" })])),
      ),
    );

    render(<AppStore />, { wrapper: Wrapper });

    expect(
      await screen.findByText(tFor("common")("appStore.unsignedPackage")),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        new RegExp(tFor("common")("appStore.declaredPrefix"), "i"),
      ),
    ).toBeInTheDocument();
  });

  it("says nothing about signatures for a module that came with the tree", async () => {
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(onePage([pkg({ author: "Core Team" })])),
      ),
    );

    render(<AppStore />, { wrapper: Wrapper });

    expect(
      await screen.findByText(new RegExp(tFor("common")("appStore.coreTeam"))),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(tFor("common")("appStore.unsignedPackage")),
    ).not.toBeInTheDocument();
  });

  // The registry stamps "Core Team" on every module of the tree. It is a
  // registry value, not a name, so the card says it in the reader's language.
  it("translates the registry's author line for a module of the tree", async () => {
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage([
            pkg({ author: "Core Team", module_type: "core", license: null }),
          ]),
        ),
      ),
    );

    await withLanguage("pl", async () => {
      render(<AppStore />, { wrapper: Wrapper });

      expect(
        await screen.findByText(
          new RegExp(tFor("common")("appStore.coreTeam")),
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Core Team/)).not.toBeInTheDocument();
    });
  });

  it("describes what a module needs in user terms, not as developer keywords", async () => {
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage([
            pkg({
              capabilities: [
                "database",
                "filesystem",
                "process",
                "custom_thing",
              ],
            }),
          ]),
        ),
      ),
    );

    await withLanguage("pl", async () => {
      render(<AppStore />, { wrapper: Wrapper });

      const line = await screen.findByText(
        new RegExp(`^${tFor("common")("appStore.capabilities", { list: "" })}`),
      );
      expect(line).not.toHaveTextContent(/database|filesystem|process/);
      expect(line).toHaveTextContent(
        tFor("common")("appStore.capability_database"),
      );
      // A community module may declare a word the app does not know: shown as is.
      expect(line).toHaveTextContent("custom_thing");
    });
  });
});

describe("AppStore in focus mode", () => {
  it("hides enabled background providers from the catalogue", async () => {
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["recipes", "shopping_lists"],
      hiddenModules: ["shopping_lists"],
      focusModule: "recipes",
      isModuleEnabled: () => true,
      isLoading: false,
      refreshModules: vi.fn(),
    });
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage([
            {
              name: "recipes",
              display_name: "Recipes",
              description: "Recipe management",
              icon: "chef-hat",
              requires: [],
              version: "1.0.0",
            },
            {
              name: "shopping_lists",
              display_name: "Shopping Lists",
              description: "Background shopping",
              icon: "shopping-cart",
              requires: [],
              version: "1.0.0",
            },
          ]),
        ),
      ),
    );
    render(<AppStore />, { wrapper: Wrapper });
    expect(
      await screen.findByRole("heading", {
        name: tFor("modules")("modules.recipes.name"),
        level: 2,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", {
        name: tFor("modules")("modules.shopping_lists.name"),
        level: 2,
      }),
    ).not.toBeInTheDocument();
  });
});

describe("AppStore — the way on from a module that is on", () => {
  const mt = tFor("modules");
  let enabled: string[];

  const stub = (name: string) => ({
    name,
    display_name: name,
    description: "x",
    icon: "box",
    category: "business",
    requires: [],
    version: "1.0.0",
    requires_api_key: false,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user = { role: "admin", is_superuser: false };
    enabled = [];
    vi.spyOn(modulesCtx, "useModules").mockImplementation(() => ({
      enabledModules: enabled,
      isModuleEnabled: (name: string) => enabled.includes(name),
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    }));
    server.use(
      http.get("/api/v1/modules/available", () =>
        HttpResponse.json(
          onePage(["sales", "webhooks", "vision", "not_built"].map(stub)),
        ),
      ),
      http.get("/api/v1/modules/:name/enable-preview", () =>
        HttpResponse.json({ resumes: 0 }),
      ),
      http.post("/api/v1/modules/toggle", async ({ request }) => {
        const { module_name } = (await request.json()) as {
          module_name: string;
        };
        enabled = [...enabled, module_name];
        return HttpResponse.json({ success: true, enabled_modules: enabled });
      }),
    );
  });

  function Address() {
    const { search, hash } = useLocation();
    return <output data-testid="address">{search + hash}</output>;
  }

  const renderStore = (address: string) =>
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter initialEntries={[address]}>
          <AppStore />
          <Address />
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it("makes opening the module the main button once it is switched on", async () => {
    renderStore("/apps?module=sales");
    const name = mt("modules.sales.name");

    const activate = await screen.findByRole("button", {
      name: `Activate ${name}`,
    });
    expect(screen.queryByRole("link", { name: `Open ${name}` })).toBeNull();
    fireEvent.click(activate);

    const open = await screen.findByRole("link", { name: `Open ${name}` });
    expect(open).toHaveAttribute("href", "/sales");
    expect(open).toHaveClass("bg-primary-700");
    // The app draws the page anew after a switch: the address keeps the card.
    // It changes once the switch is answered, which can be after the link shows.
    await waitFor(() =>
      expect(screen.getByTestId("address")).toHaveTextContent(
        "?module=sales#module-sales",
      ),
    );
  });

  it("opens a module whose only screen is a settings section there", async () => {
    enabled = ["webhooks"];
    renderStore("/apps");

    expect(
      await screen.findByRole("link", {
        name: `Open ${mt("modules.webhooks.name")}`,
      }),
    ).toHaveAttribute("href", "/settings/webhooks");
  });

  it("offers nothing to open where the module has no screen", async () => {
    enabled = ["vision", "not_built"];
    renderStore("/apps");

    expect(
      await screen.findByRole("button", { name: "Deactivate not_built" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Open / })).toBeNull();
  });

  it("brings the card the address names into view", async () => {
    const scrolled: Element[] = [];
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this);
    };
    renderStore("/apps#module-webhooks");

    await waitFor(() => expect(scrolled).toHaveLength(1));
    expect(scrolled[0]).toHaveTextContent(mt("modules.webhooks.name"));
  });
});
