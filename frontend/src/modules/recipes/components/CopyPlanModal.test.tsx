import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { tFor, withLanguage } from "@/test/mocks/i18n";
import { CopyPlanModal } from "./CopyPlanModal";

const t = tFor("recipes");

function renderModal(over: Partial<Parameters<typeof CopyPlanModal>[0]> = {}) {
  return render(
    <CopyPlanModal
      copyStart="2026-12-12"
      copyEnd="2026-12-18"
      planName="Christmas week"
      sourceStart="2026-12-05"
      sourceEnd="2026-12-11"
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
    expect(screen.getByText("From the plan “Christmas week”.")).toBeVisible();
    expect(screen.queryByTestId("copy-plan-overlap")).toBeNull();
  });

  it("says when the chosen range overlaps the source plan", () => {
    renderModal({ copyStart: "2026-12-10", copyEnd: "2026-12-16" });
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
