import "@/modules/shopping_lists/module";
import "@/modules/stock_takes/module";
import "@/modules/equipment/module";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Package } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";

import {
  useModulePageHeader,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { signInWith } from "@/test/auth";

import ModuleShell from "./ModuleShell";
import "@/modules/warehouse/module";

const enabled = vi.hoisted(() => ({ modules: ["warehouse"] }));
vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({
    enabledModules: enabled.modules,
    hiddenModules: [],
    focusModule: null,
    focusStatus: "ready",
    isModuleEnabled: (name: string) => name === "warehouse",
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

const reader = vi.hoisted(() => ({ isAdmin: true }));
vi.mock("@/hooks/useHasRole", () => ({
  useRoleCheck: () => (roles?: string[]) =>
    reader.isAdmin || !roles?.includes("admin"),
}));

/**
 * The module tabs stick under the top bar, and under the notice strip when
 * there is one: they take the strip's height from the shell, which is zero
 * when the strip is empty, and a layer from the z-index system.
 *
 * The two bars stick at different offsets, so scrolling never has one covering
 * the other — the demo notice must not hide the tabs, nor the tabs the notice
 * and its "Start over" button.
 */
describe("ModuleShell — the module tabs", () => {
  it("stack under the notice strip and take their layer from the z-index system", () => {
    signInWith(["warehouse:read"]);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/warehouse"]}>
          <Routes>
            <Route
              path="/warehouse/*"
              element={<ModuleShell moduleName="warehouse" />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const tabs = screen.getByRole("navigation", { name: /module/i });
    expect(tabs.className).toContain(
      "top-[calc(var(--app-bar-height)+var(--app-notice-height,0px))]",
    );
    expect(tabs.className).toContain("z-[var(--z-module-nav)]");
    expect(tabs.className).not.toMatch(/\bz-\d+\b/);
  });
});

describe("ModuleShell — a subtitle on a phone", () => {
  moduleRegistry.register({
    name: "shell-subtitle-test",
    routes: [],
    moduleNav: {
      basePath: "/shell-subtitle-test",
      items: [
        {
          path: "/shell-subtitle-test",
          icon: Package,
          labelKey: "plainTab",
          subtitleKey: "plainSubtitle",
        },
        {
          path: "/shell-subtitle-test/kept",
          icon: Package,
          labelKey: "keptTab",
          subtitleKey: "keptSubtitle",
          subtitleOnPhone: true,
        },
      ],
    },
  });

  const open = (path: string) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route
              path="/shell-subtitle-test/*"
              element={<ModuleShell moduleName="shell-subtitle-test" />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it("is left out unless the screen asks for it", () => {
    open("/shell-subtitle-test");
    expect(screen.getByText("plainSubtitle")).toHaveClass("hidden", "sm:block");
  });

  it("stays where a module says it carries the screen's one fact", () => {
    open("/shell-subtitle-test/kept");
    expect(screen.getByText("keptSubtitle")).not.toHaveClass("hidden");
  });
});

describe("ModuleShell — a page that draws its own heading", () => {
  function OwnHeading() {
    const { setHeader } = useModulePageHeader();
    useEffect(() => setHeader({ untitled: true }), [setHeader]);
    return <p>the page</p>;
  }

  it("is given no title, not even its tab's", () => {
    moduleRegistry.register({
      name: "shell-untitled-test",
      routes: [],
      moduleNav: {
        basePath: "/shell-untitled-test",
        items: [
          {
            path: "/shell-untitled-test",
            icon: Package,
            labelKey: "tabName",
            subtitleKey: "tabSubtitle",
          },
        ],
      },
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/shell-untitled-test"]}>
          <Routes>
            <Route
              path="/shell-untitled-test"
              element={<ModuleShell moduleName="shell-untitled-test" />}
            >
              <Route index element={<OwnHeading />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByText("the page")).toBeInTheDocument();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(screen.queryByText("tabSubtitle")).not.toBeInTheDocument();
  });
});

/**
 * A module may re-skin the brand palette while its screens are on show. The
 * shell applies the variables on <html> and must give the page back exactly as
 * it found it, or the next module opens in the previous one's colours.
 */
describe("ModuleShell — a module's theme variables", () => {
  it("applies them while mounted and restores or removes them on unmount", () => {
    moduleRegistry.register({
      name: "shell-theme-test",
      routes: [],
      moduleNav: {
        basePath: "/shell-theme-test",
        items: [{ path: "/shell-theme-test", icon: Package, labelKey: "x" }],
      },
      theme: {
        cssVariables: {
          "--shell-test-had-value": "10 20 30",
          "--shell-test-was-unset": "40 50 60",
        },
      },
    });
    const root = document.documentElement;
    root.style.setProperty("--shell-test-had-value", "1 2 3");

    const { unmount } = render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/shell-theme-test"]}>
          <Routes>
            <Route
              path="/shell-theme-test/*"
              element={<ModuleShell moduleName="shell-theme-test" />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(root.style.getPropertyValue("--shell-test-had-value")).toBe(
      "10 20 30",
    );
    expect(root.style.getPropertyValue("--shell-test-was-unset")).toBe(
      "40 50 60",
    );

    unmount();

    expect(root.style.getPropertyValue("--shell-test-had-value")).toBe("1 2 3");
    expect(root.style.getPropertyValue("--shell-test-was-unset")).toBe("");
    root.style.removeProperty("--shell-test-had-value");
  });
});

/**
 * A page nested under the module's base tab — an order's page, its linked
 * receipts — belongs to that tab, so the bar highlights it instead of
 * showing nothing; a page under another tab keeps that tab.
 */
describe("ModuleShell — the active tab of a nested page", () => {
  moduleRegistry.register({
    name: "shell-fallback-test",
    routes: [],
    moduleNav: {
      basePath: "/shell-fallback-test",
      items: [
        { path: "/shell-fallback-test", icon: Package, labelKey: "baseTab" },
        {
          path: "/shell-fallback-test/other",
          icon: Package,
          labelKey: "otherTab",
        },
      ],
    },
  });

  const open = (path: string) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route
              path="/shell-fallback-test/*"
              element={<ModuleShell moduleName="shell-fallback-test" />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it("highlights the base tab for a page that sits under no other tab", () => {
    open("/shell-fallback-test/42/details");

    expect(screen.getByRole("link", { name: /baseTab/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: /otherTab/ })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("keeps the other tab for a page under it", () => {
    open("/shell-fallback-test/other/42");

    expect(screen.getByRole("link", { name: /otherTab/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: /baseTab/ })).not.toHaveAttribute(
      "aria-current",
    );
  });
});

/**
 * The asset card, its edit form and the add form keep module-level addresses
 * rather than sitting under /equipment/assets. They are still the assets
 * screen's work, so the bar must underline Zasoby — including when the card
 * answers that the asset is not there.
 */
describe("ModuleShell — a tab names screens outside its own path", () => {
  const open = (path: string) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route
              path="/equipment/*"
              element={<ModuleShell moduleName="equipment" />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it.each([
    ["/equipment/add", "the add form"],
    ["/equipment/unknown-id", "an asset card whose record is gone"],
    ["/equipment/unknown-id/edit", "the edit form"],
  ])("keeps Zasoby active on %s (%s)", (path) => {
    open(path);

    expect(screen.getByRole("link", { name: "Assets" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("leaves a campaign's page with Attestations", () => {
    open("/equipment/campaigns/campaign-1");

    expect(screen.getByRole("link", { name: "Attestations" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Assets" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("marks nothing on a page whose tab the reader is not shown", () => {
    reader.isAdmin = false;
    try {
      open("/equipment/settings");

      expect(
        screen.queryByRole("link", { name: "Settings" }),
      ).not.toBeInTheDocument();
      // Neither the base tab nor the one whose pattern fits the address.
      expect(
        screen.getAllByRole("link").filter((l) => l.matches("[aria-current]")),
      ).toEqual([]);
    } finally {
      reader.isAdmin = true;
    }
  });
});

describe("ModuleShell — the link to the level above", () => {
  const item = (path: string, labelKey: string) => ({
    path,
    icon: Package,
    labelKey,
  });
  moduleRegistry.register({
    name: "level-menu-test",
    routes: [],
    moduleNav: {
      basePath: "/level-menu-test",
      items: [
        item("/level-menu-test", "todayTab"),
        item("/level-menu-test/orders", "ordersTab"),
      ],
    },
  });
  moduleRegistry.register({
    name: "level-single-test",
    routes: [],
    launcher: { displayName: "moduleName", icon: Package },
    moduleNav: {
      basePath: "/level-single-test",
      items: [item("/level-single-test", "listTab")],
    },
  });
  moduleRegistry.register({
    name: "level-renaming-test",
    routes: [],
    navOverrides: [
      { targetPath: "/level-menu-test/orders", labelKey: "renamedTab" },
    ],
  });

  function RecordPage({ header }: { header: PageHeaderData }) {
    const { setHeader } = useModulePageHeader();
    useEffect(
      () => setHeader({ title: "The record", ...header }),
      [header, setHeader],
    );
    return null;
  }

  const open = (header: PageHeaderData, modules: string[]) => {
    enabled.modules = modules;
    return render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/level-menu-test/orders/42"]}>
          <Routes>
            <Route element={<ModuleShell moduleName="level-menu-test" />}>
              <Route path="*" element={<RecordPage header={header} />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };
  const link = (name: string | RegExp) => screen.getByRole("link", { name });

  afterEach(() => {
    enabled.modules = ["warehouse"];
  });

  it("takes the name a page gives its own level", () => {
    const onSelect = vi.fn();
    open(
      { parent: { label: "Order 42", to: "/level-menu-test/42", onSelect } },
      ["level-menu-test"],
    );
    act(() => link(/^Back:\s*Order 42$/).click());
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("names it by the menu item of the address", () => {
    open({ backTo: "/level-menu-test/orders?status=open" }, [
      "level-menu-test",
    ]);
    expect(link(/^Back:\s*ordersTab$/)).toHaveAttribute(
      "href",
      "/level-menu-test/orders?status=open",
    );
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  it("names it as the menu does where another module renames the item", () => {
    open({ backTo: "/level-menu-test/orders" }, [
      "level-menu-test",
      "level-renaming-test",
    ]);
    expect(link(/^Back:\s*renamedTab$/)).toBeInTheDocument();
  });

  it("names a module of one screen by the module", () => {
    open({ backTo: "/level-single-test" }, [
      "level-menu-test",
      "level-single-test",
    ]);
    expect(link(/^Back:\s*moduleName$/)).toBeInTheDocument();
  });

  it("prefers the name a page gives the address", () => {
    open({ backTo: "/level-menu-test/42", backLabel: "Order 42" }, [
      "level-menu-test",
    ]);
    expect(link(/^Back:\s*Order 42$/)).toBeInTheDocument();
  });

  it("says Back where no menu has the address", () => {
    open({ backTo: "/level-menu-test/42" }, ["level-menu-test"]);
    expect(link("Back")).toHaveAttribute("href", "/level-menu-test/42");
  });

  // jsdom lays nothing out, so the class that carries the inset is pinned.
  it("gives the header's inset under a menu up to the link, and keeps it without one", () => {
    const low = "md:touch:[@media(max-height:500px)]:-mt-4";
    const inset = () =>
      document.querySelector("[data-page-header]")!.parentElement!;
    const { unmount } = open({ backTo: "/level-menu-test/orders" }, [
      "level-menu-test",
    ]);
    expect(inset()).toHaveClass("sm:touch:pt-0", low);
    unmount();
    open({ title: "Orders" }, ["level-menu-test"]);
    expect(inset()).not.toHaveClass("sm:touch:pt-0");
    expect(inset()).not.toHaveClass(low);
  });

  it("learns the name of a module whose code arrives later", () => {
    open({ backTo: "/level-late-test" }, [
      "level-menu-test",
      "level-late-test",
    ]);
    expect(link("Back")).toBeInTheDocument();
    act(() =>
      moduleRegistry.register({
        name: "level-late-test",
        routes: [],
        moduleNav: {
          basePath: "/level-late-test",
          items: [item("/level-late-test", "lateTab")],
        },
      }),
    );
    expect(link(/^Back:\s*lateTab$/)).toBeInTheDocument();
  });
});
