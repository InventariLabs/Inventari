import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MealPlanCalendar } from "./MealPlanCalendar";
import type { MealPlan } from "@/modules/recipes/types/mealplans";
import { tFor, withLanguage } from "@/test/mocks/i18n";
import { signInWith, signOut } from "@/test/auth";
import { mockPhoneViewport } from "@/test/viewport";
import type { MealPlanEntry } from "@/modules/recipes/types/mealplans";

function mealPlan(): MealPlan {
  return {
    id: "mp1",
    name: null,
    // 2026-08-14 is a Friday, 2026-08-15 a Saturday.
    start_date: "2026-08-14",
    end_date: "2026-08-15",
    enabled_slots: ["BREAKFAST", "LUNCH", "DINNER"],
    default_servings: 2,
    shopping_list_id: null,
    meals_added_since_list: false,
    notes: null,
    entries: [],
    daily_nutrition_summary: [],
    created_by: "u1",
    created_at: "2026-08-14T08:00:00Z",
    updated_at: "2026-08-14T08:00:00Z",
  };
}

function renderCalendar() {
  const plan = mealPlan();
  const noop = vi.fn();
  return render(
    <MealPlanCalendar
      plan={plan}
      onAddEntry={noop}
      onRemoveEntry={noop}
      onCookEntry={noop}
      onMoveEntry={noop}
      t={tFor("recipes")}
    />,
  );
}

describe("MealPlanCalendar day/month labels", () => {
  it("renders Polish day and month names when the interface is Polish", async () => {
    await withLanguage("pl", () => {
      renderCalendar();
      // date-fns `pl` locale abbreviates weekdays with a trailing dot.
      expect(screen.getByText("pt.")).toBeInTheDocument();
      expect(screen.getByText("sob.")).toBeInTheDocument();
      expect(screen.getByText("14 sie")).toBeInTheDocument();
      expect(screen.queryByText("Fri")).not.toBeInTheDocument();
      expect(screen.queryByText(/Aug/)).not.toBeInTheDocument();
    });
  });

  it("keeps English day and month names in the English interface", async () => {
    await withLanguage("en", () => {
      renderCalendar();
      expect(screen.getByText("Fri")).toBeInTheDocument();
      expect(screen.getByText("Sat")).toBeInTheDocument();
      expect(screen.getByText("14 Aug")).toBeInTheDocument();
    });
  });
});

/**
 * Measured at 390px on a seven-day plan: the grid showed two and a half days,
 * 562 of its 928 pixels off-screen and no sign of it. This screen exists to
 * show a week — where the gaps are, what repeats — so on a phone the axis
 * turns: a day at a time, each meal on its own full-width row.
 */
describe("MealPlanCalendar on a phone", () => {
  beforeEach(() => mockPhoneViewport());

  it("gives every day of the plan its own block, with every meal named in it", async () => {
    await withLanguage("en", () => {
      const { container } = renderCalendar();

      // Both days of the plan, not the first two of seven columns.
      const days = container.querySelectorAll("section");
      expect(days).toHaveLength(2);
      // Each day names its three meals, so no cell depends on a row header
      // that has scrolled out of sight.
      for (const day of days) {
        for (const meal of ["Breakfast", "Lunch", "Dinner"]) {
          expect(
            [...day.querySelectorAll("p")].some((p) => p.textContent === meal),
          ).toBe(true);
        }
      }
    });
  });

  it("draws no horizontally scrolling grid at that width", async () => {
    await withLanguage("en", () => {
      const { container } = renderCalendar();

      expect(container.querySelector(".overflow-x-auto")).toBeNull();
      expect(container.querySelector(".min-w-\\[600px\\]")).toBeNull();
    });
  });
});

describe("MealPlanCalendar on a desktop", () => {
  // jsdom has no layout, so the padding is pinned by its class. A filled
  // cell is `-m-0.5` to leave room for its drop ring; with no padding on the
  // grid the last column ran 2px past the track and the grid grew a scrollbar.
  it("pads the grid so the filled cells' negative margin stays inside it", () => {
    const { container } = renderCalendar();
    const grid = container.querySelector(".min-w-\\[600px\\]");
    expect(grid).not.toBeNull();
    expect(grid?.className).toContain("p-0.5");
  });
});

describe("MealPlanCalendar today", () => {
  beforeEach(() => {
    // The plan below runs 2026-08-14 to 2026-08-15.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 7, 15, 12));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["a phone", true],
    ["a desktop", false],
  ])("names today and only today on %s", async (_screen, narrow) => {
    if (narrow) mockPhoneViewport();

    await withLanguage("en", () => {
      const { container } = renderCalendar();

      const marked = container.querySelectorAll('[aria-current="date"]');
      expect(marked).toHaveLength(1);
      expect(marked[0]).toHaveTextContent("Today");
      expect(marked[0]).toHaveTextContent(/15 Aug|August 15/);
    });
  });
});

describe("MealPlanCalendar day list", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 7, 15, 12));
    signInWith(["recipes:read", "recipes:write", "recipes:consume"]);
    mockPhoneViewport();
  });
  afterEach(() => {
    vi.useRealTimers();
    signOut();
  });

  const dish = (overrides: Partial<MealPlanEntry> = {}): MealPlanEntry =>
    ({
      id: "e1",
      plan_id: "mp1",
      recipe_id: "r1",
      recipe_name: "Pancakes",
      date: "2026-08-15",
      slot: "LUNCH",
      servings: 2,
      order: 0,
      is_completed: false,
      picking_session_id: null,
      picking_open: false,
      recipe_image_url: null,
      notes: null,
      ...overrides,
    }) as MealPlanEntry;

  function renderDays(entries: MealPlanEntry[], plan: Partial<MealPlan> = {}) {
    const on = { add: vi.fn(), remove: vi.fn(), cook: vi.fn(), move: vi.fn() };
    render(
      <MealPlanCalendar
        plan={{ ...mealPlan(), ...plan, entries }}
        onAddEntry={on.add}
        onRemoveEntry={on.remove}
        onCookEntry={on.cook}
        onMoveEntry={on.move}
        t={tFor("recipes")}
      />,
    );
    return on;
  }

  it("lists a meal's dishes in its row and opens one at a time", async () => {
    await withLanguage("en", () => {
      const on = renderDays([
        dish(),
        dish({ id: "e2", recipe_name: "Fried rice", servings: 3 }),
      ]);
      const lunch = screen
        .getAllByTestId("meal-row")
        .find((row) => within(row).queryByText("Pancakes"))!;
      expect(lunch).toHaveTextContent(/^Lunch/);
      expect(lunch).toHaveTextContent("Fried rice3 servings");
      expect(
        within(lunch).queryByRole("button", { name: /Cook Now/ }),
      ).not.toBeInTheDocument();

      fireEvent.click(within(lunch).getByRole("button", { name: /^Pancakes/ }));
      fireEvent.click(
        within(lunch).getByRole("button", { name: "Cook Now: Pancakes" }),
      );
      expect(on.cook).toHaveBeenCalledWith("e1");
      expect(
        within(lunch).getByRole("button", { name: "Drag to move: Pancakes" }),
      ).toBeInTheDocument();

      fireEvent.click(
        within(lunch).getByRole("button", { name: /^Fried rice/ }),
      );
      expect(
        within(lunch).queryByRole("button", { name: "Cook Now: Pancakes" }),
      ).not.toBeInTheDocument();
      fireEvent.click(
        within(lunch).getByRole("button", {
          name: "Remove Fried rice from plan",
        }),
      );
      expect(on.remove).toHaveBeenCalledWith("e2");

      fireEvent.click(
        within(lunch).getByRole("button", { name: /Add a meal: Lunch/ }),
      );
      expect(on.add).toHaveBeenCalledWith("2026-08-15", "LUNCH");
    });
  });

  it("says how a past dish stands, and offers only an open picking there", async () => {
    await withLanguage("en", () => {
      const on = renderDays([
        dish({ date: "2026-08-14" }),
        dish({
          id: "e2",
          recipe_name: "Soup",
          date: "2026-08-14",
          slot: "DINNER",
          picking_open: true,
        }),
        dish({
          id: "e3",
          recipe_name: "Porridge",
          date: "2026-08-14",
          slot: "BREAKFAST",
          is_completed: true,
        }),
      ]);
      const [breakfast, lunch, dinner] = screen.getAllByTestId("meal-row");
      expect(within(breakfast).getByLabelText("Completed")).toBeInTheDocument();
      expect(breakfast).not.toHaveTextContent("Not cooked");
      expect(lunch).toHaveTextContent("Not cooked");
      expect(within(lunch).queryByRole("button")).not.toBeInTheDocument();
      expect(dinner).toHaveTextContent("Picking unfinished");

      fireEvent.click(within(dinner).getByRole("button", { name: /^Soup/ }));
      expect(
        within(dinner)
          .getAllByRole("button")
          .map((button) => button.getAttribute("aria-label")),
      ).toEqual([null, "Resume picking: Soup"]);
      fireEvent.click(
        within(dinner).getByRole("button", { name: "Resume picking: Soup" }),
      );
      expect(on.cook).toHaveBeenCalledWith("e2");
    });
  });

  it("opens on today, unless today leads the plan", async () => {
    const seen: string[] = [];
    const scroll = vi
      .spyOn(HTMLElement.prototype, "scrollIntoView")
      .mockImplementation(function (this: HTMLElement) {
        seen.push(this.querySelector("h3")?.textContent ?? "");
      });
    await withLanguage("en", async () => {
      renderDays([], { start_date: "2026-08-15", end_date: "2026-08-16" });
      await new Promise((done) => requestAnimationFrame(done));
      expect(seen).toEqual([]);

      renderDays([]);
      await waitFor(() => expect(seen).toHaveLength(1));
      expect(seen[0]).toContain("Today");
    });
    scroll.mockRestore();
  });
});
