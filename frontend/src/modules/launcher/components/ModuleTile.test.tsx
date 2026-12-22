import { render, screen } from "@testing-library/react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { Package } from "lucide-react";
import type { FrontendModule } from "@/lib/moduleRegistry";
import { withLanguage } from "@/test/mocks/i18n";
import { ModuleTile } from "./ModuleTile";

const module = {
  id: "inventory",
  launcher: { icon: Package, displayName: "Inventory", linkTo: "/inventory" },
  routes: [],
} as unknown as FrontendModule;

function renderTile(
  statusBadge: { count: number; labelKey: string; failed?: boolean } | null,
) {
  return render(
    <MemoryRouter>
      <ModuleTile module={module} statusBadge={statusBadge} />
    </MemoryRouter>,
  );
}

describe("ModuleTile status badge", () => {
  it("says what the number counts, not just the number", () => {
    renderTile({ count: 2, labelKey: "inventory:statusBadge.needsAttention" });
    // A bare "2" on a tile says nothing; the pill names what it counts and
    // the link carries the same sentence for a hover or a screen reader.
    // Both layouts carry it: the phone layout has no room for a pill, so the
    // sentence sits under the name there, visible rather than only a title.
    // The tile translates the module's key, as the feed does an action
    // item's: a module hands over a key, never words in one language.
    expect(screen.getAllByText("2 need attention")).toHaveLength(2);
    const link = screen.getByRole("link");
    expect(link).toHaveAccessibleName(/^Inventory.*2 need attention/);
    expect(link).toHaveAttribute("title", "Inventory, 2 need attention");
  });

  it("shows no badge and no title when nothing is counted", () => {
    renderTile(null);
    expect(screen.getByRole("link")).not.toHaveAttribute("title");
  });

  it("puts a failed read into the link's accessible name", () => {
    renderTile({ count: 0, labelKey: "", failed: true });
    expect(screen.getByRole("link")).toHaveAccessibleName(
      /^Inventory.*could not be read/i,
    );
  });

  /**
   * An `aria-label` of the module's name replaced everything else the tile
   * shows — the description under it, the count — so a voice user reading
   * the card aloud named something the link did not answer to (WCAG 2.5.3).
   */
  it("takes its name from the words it shows", () => {
    const described = {
      ...module,
      launcher: { ...module.launcher, description: "Track what you have" },
    } as FrontendModule;
    render(
      <MemoryRouter>
        <ModuleTile module={described} />
      </MemoryRouter>,
    );

    const link = screen.getByRole("link");
    expect(link).not.toHaveAttribute("aria-label");
    expect(link).toHaveAccessibleName(/^Inventory\b.*Track what you have/);
  });
});

describe("ModuleTile status badge in Russian", () => {
  it.each([
    [1, "1 задача на сегодня"],
    [2, "2 задачи на сегодня"],
    [5, "5 задач на сегодня"],
    [21, "21 задача на сегодня"],
  ])("inflects the task count %i as %s", async (count, expected) => {
    await withLanguage("ru", () => {
      renderTile({ count, labelKey: "warehouse:statusBadge.todo" });
      expect(screen.getAllByText(expected)).toHaveLength(2);
    });
  });
});

describe("ModuleTile phone label", () => {
  const labelOf = (displayName: string) => {
    const named = {
      ...module,
      launcher: { ...module.launcher, displayName },
    } as FrontendModule;
    render(
      <MemoryRouter>
        <ModuleTile module={named} />
      </MemoryRouter>,
    );
    return screen.getAllByText(displayName)[0];
  };

  /**
   * jsdom lays nothing out, so the two widths are stated: the longest word's,
   * measured with the label at the regular size, and the label box's.
   */
  const labelWidths = (word: number, tile: number) => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        const measuring = (this as HTMLElement).style.fontSize !== "";
        return { width: measuring ? word : tile } as DOMRect;
      },
    );
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("steps a label with a word wider than its tile down a size", () => {
    labelWidths(99, 81);
    expect(labelOf("Geräteverfolgung")).toHaveClass("text-[10px]");
  });

  it("steps down for a word over by a fraction of a pixel", () => {
    labelWidths(85.3, 85);
    expect(labelOf("Wypożyczenia")).toHaveClass("text-[10px]");
  });

  it("keeps a long word that fits at the size of its neighbours", () => {
    labelWidths(84.6, 85);
    expect(labelOf("Wypożyczenia")).toHaveClass("text-xs");
  });

  it("leaves a short name at the regular size", () => {
    expect(labelOf("Inventory")).toHaveClass("text-xs");
  });
});

describe("ModuleTile of a module that names no colour", () => {
  it("is filled like the others, so it does not read as switched off", () => {
    const { container } = render(
      <MemoryRouter>
        <ModuleTile module={module} />
      </MemoryRouter>,
    );

    const icons = container.querySelectorAll("svg");
    expect(icons).toHaveLength(2);
    for (const icon of icons) {
      expect(icon).toHaveClass("text-white");
      expect(icon.parentElement).toHaveClass("bg-primary-600");
    }
    expect(screen.getAllByText("Inventory")[0]).toHaveClass("text-on");
  });
});
