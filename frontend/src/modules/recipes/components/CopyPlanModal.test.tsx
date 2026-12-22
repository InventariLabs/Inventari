import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { addDays, format } from "date-fns";
import { tFor, withLanguage } from "@/test/mocks/i18n";
import { CopyPlanModal } from "./CopyPlanModal";

const t = tFor("recipes");

// Dates sit at a fixed distance from today, so the calendar can never overtake
// them and the copy always starts after the source plan ends.
const day = (offset: number) =>
  format(addDays(new Date(), offset), "yyyy-MM-dd");

function renderModal(over: Partial<Parameters<typeof CopyPlanModal>[0]> = {}) {
  return render(
    <CopyPlanModal
      copyStart={day(7)}
      copyEnd={day(13)}
      planName="Christmas week"
      sourceStart={day(0)}
      sourceEnd={day(6)}
      isPending={false}
      onStartChange={vi.fn()}
      onEndChange={vi.fn()}
      onConfirm={vi.fn()}
      onClose={vi.fn()}
      t={t}
      {...over}
    />,
  );
}

describe("CopyPlanModal — what the copy repeats", () => {
  it("names the plan the meals come from", () => {
    renderModal();
    expect(screen.getByText(/From the plan “Christmas week”\./)).toBeVisible();
    // What happens to the week copied into is said before the dates.
    expect(
      screen.getByText(/Meals already planned in those days stay/),
    ).toBeVisible();
    expect(screen.queryByTestId("copy-plan-overlap")).toBeNull();
  });

  it("says when the chosen range overlaps the source plan", () => {
    renderModal({ copyStart: day(3), copyEnd: day(9) });
    expect(screen.getByTestId("copy-plan-overlap")).toHaveTextContent(
      /overlaps the source plan/i,
    );
  });
});

describe("CopyPlanModal — the copy result reads as a sentence", () => {
  it("starts the Polish toast with a capital letter", async () => {
    await withLanguage("pl", () => {
      const pl = tFor("recipes");
      expect(pl("meal_planner.copy_copied", { count: 4 })).toMatch(
        /^Skopiowano 4 posiłki/,
      );
    });
  });
});
