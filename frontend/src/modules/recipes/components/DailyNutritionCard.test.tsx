import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { withLanguage } from "@/test/mocks/i18n";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { DailyNutritionCard } from "./DailyNutritionCard";

vi.mock("@/hooks/useMediaQuery", () => ({ useMediaQuery: vi.fn() }));

beforeEach(() => {
  vi.mocked(useMediaQuery).mockReturnValue(false);
});

const day = (generic_values: boolean, date = "2026-11-02") => ({
  date,
  calories_kcal: 700,
  protein_g: 24,
  fat_g: 10,
  carbs_g: 130,
  coverage: 1,
  generic_values,
});

function renderOpen(card: ReactElement) {
  const rendered = render(card);
  fireEvent.click(screen.getByRole("button", { expanded: false }));
  return rendered;
}

describe("DailyNutritionCard — folded until asked for", () => {
  it("shows only its title, then the table with the calories first", () => {
    render(<DailyNutritionCard days={[day(false)]} />);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Nutrition: protein, fat, carbs",
        expanded: false,
      }),
    );

    // Beside the date, so a phone shows them without scrolling sideways.
    expect(
      screen.getAllByRole("columnheader").map((cell) => cell.textContent),
    ).toEqual(["Date", "Calories", "Carbs", "Protein", "Fat"]);
  });

  it("keeps its title to one line on a phone", () => {
    vi.mocked(useMediaQuery).mockReturnValue(true);
    render(<DailyNutritionCard days={[day(false)]} />);
    expect(
      screen.getByRole("button", { name: "Nutrition", expanded: false }),
    ).toBeVisible();
  });
});

describe("DailyNutritionCard — where the totals come from", () => {
  it("says the totals add up estimates from labels or Open Food Facts", () => {
    renderOpen(<DailyNutritionCard days={[day(false)]} />);
    expect(
      screen.getByText(/add up one serving of each recipe.*Open Food Facts/),
    ).toBeVisible();
    expect(screen.queryByText(/generic values/)).not.toBeInTheDocument();
  });

  it("says so when any day used generic values", () => {
    renderOpen(
      <DailyNutritionCard days={[day(false), day(true, "2026-11-03")]} />,
    );
    expect(screen.getByText(/Some use generic values/)).toBeVisible();
  });
});

describe("DailyNutritionCard — a value stays whole", () => {
  it("keeps every number with its unit on one line", () => {
    renderOpen(<DailyNutritionCard days={[day(false)]} />);
    for (const text of ["130.0 g", "24.0 g", "10.0 g", "700 kcal"]) {
      expect(screen.getByText(text)).toHaveClass("whitespace-nowrap");
    }
    expect(screen.getByText("Calories")).toHaveClass("whitespace-nowrap");
  });
});

describe("DailyNutritionCard — the reader's decimal mark and an estimate's precision", () => {
  it("writes fractional totals with the decimal comma on a Polish screen", async () => {
    await withLanguage("pl", () => {
      renderOpen(
        <DailyNutritionCard
          days={[
            {
              ...day(false),
              carbs_g: 13.8,
              protein_g: 0.87,
              fat_g: 4,
              calories_kcal: 121.99,
            },
          ]}
        />,
      );
      for (const text of ["13,8 g", "0,9 g", "4,0 g", "122 kcal"]) {
        expect(screen.getByText(text)).toBeInTheDocument();
      }
    });
  });
});

describe("DailyNutritionCard — the date column on a phone", () => {
  it("drops the weekday prefix so the calories column keeps its room", () => {
    vi.mocked(useMediaQuery).mockReturnValue(true);
    renderOpen(<DailyNutritionCard days={[day(false, "2026-11-02")]} />);

    // A 390 px phone cannot fit the weekday and the calories column; the
    // date alone still tells the days apart.
    expect(screen.getByText("2 Nov")).toBeVisible();
    expect(screen.queryByText(/Mon 2 Nov/)).not.toBeInTheDocument();
  });
});

describe("DailyNutritionCard — a day nothing was measured on", () => {
  it("says there is no data rather than data for 0% of ingredients", () => {
    renderOpen(<DailyNutritionCard days={[{ ...day(false), coverage: 0 }]} />);

    expect(
      screen.getByText("No nutrition data for this day's ingredients"),
    ).toBeVisible();
    expect(screen.queryByText(/0%/)).not.toBeInTheDocument();
  });
});
