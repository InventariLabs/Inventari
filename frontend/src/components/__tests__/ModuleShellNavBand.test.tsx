import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Package } from "lucide-react";
import ModuleShell from "@/components/ModuleShell";

/**
 * The nav bar appears from two items up — a tab that selects the module's only
 * page is noise. A single-screen module renders no blank band in its place
 * (UI_GUIDELINES §2.14): the page title is the first thing under the app bar.
 */

const getModuleNav = vi.fn();

vi.mock("@/lib/moduleRegistry", async () => {
  const actual = await vi.importActual<typeof import("@/lib/moduleRegistry")>(
    "@/lib/moduleRegistry",
  );
  return {
    ...actual,
    moduleRegistry: {
      getModuleNav: (name: string) => getModuleNav(name),
      getModule: () => undefined,
      // No focus module in these tests — the shell stays with the module
      // whose route tree it is.
      getShellModule: () => null,
      getNavOverrides: () => [],
      subscribe: () => () => {},
    },
  };
});

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({ enabledModules: ["warehouse"] }),
}));

function navWith(count: number) {
  return {
    basePath: "/warehouse",
    items: Array.from({ length: count }, (_, i) => ({
      path: `/warehouse/documents/tab${i}`,
      labelKey: `tab${i}`,
      icon: Package,
    })),
  };
}

function renderShell() {
  return render(
    <MemoryRouter initialEntries={["/warehouse/documents/tab0"]}>
      <ModuleShell moduleName="warehouse" />
    </MemoryRouter>,
  );
}

describe("module nav band", () => {
  beforeEach(() => getModuleNav.mockReset());

  it("renders the tab bar for a module with several screens", () => {
    getModuleNav.mockReturnValue(navWith(3));
    const { container } = renderShell();

    expect(screen.getByRole("navigation")).toBeInTheDocument();
    expect(container.querySelector('[aria-hidden="true"].h-touch')).toBeNull();
  });

  it("leaves no blank band above a single-screen module", () => {
    getModuleNav.mockReturnValue(navWith(1));
    const { container } = renderShell();

    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    // The app bar keeps its line while nothing carries this.
    expect(container.querySelector("[data-module-nav]")).toBeNull();
    expect(container.querySelector('[aria-hidden="true"].h-touch')).toBeNull();
  });

  /** jsdom lays nothing out: these pin the classes that give the look. */
  const classes = (el: Element | null | undefined) =>
    el?.className.split(/\s+/) ?? [];

  it("holds the screens in one grey track, the open one on a card", () => {
    getModuleNav.mockReturnValue(navWith(3));
    renderShell();

    const nav = screen.getByRole("navigation");
    const [open, ...others] = within(nav).getAllByRole("link");
    expect(classes(nav.firstElementChild)).toEqual(
      expect.arrayContaining(["bg-surface-raised", "rounded-xl", "max-w-full"]),
    );
    expect(open).toHaveAttribute("aria-current", "page");
    expect(classes(open)).toEqual(
      expect.arrayContaining(["bg-surface-card", "shadow-sm", "ring-1"]),
    );
    expect(others).toHaveLength(2);
    for (const other of others) {
      expect(other).not.toHaveAttribute("aria-current");
      expect(classes(other)).toContain("text-on-secondary");
      expect(classes(other)).not.toContain("bg-surface-card");
    }
  });

  it("marks the open screen without the colour a profile repaints", () => {
    getModuleNav.mockReturnValue(navWith(2));
    renderShell();

    expect(screen.getByRole("navigation").innerHTML).not.toMatch(/primary/);
  });

  it("stays a list of links, not tabs", () => {
    getModuleNav.mockReturnValue(navWith(2));
    renderShell();

    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("link").map((l) => l.getAttribute("href")),
    ).toEqual(["/warehouse/documents/tab0", "/warehouse/documents/tab1"]);
  });

  it("starts where the app bar's logo does, and draws the only line", () => {
    getModuleNav.mockReturnValue(navWith(2));
    renderShell();

    const nav = classes(screen.getByRole("navigation"));
    expect(nav.filter((c) => /(^|:)px-/.test(c))).toEqual(["px-3", "lg:px-4"]);
    expect(nav).toContain("border-b");
    expect(nav).not.toContain("border-t");
  });
});
