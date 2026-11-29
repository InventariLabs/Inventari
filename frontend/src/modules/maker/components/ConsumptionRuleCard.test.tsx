import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ConsumptionRuleCard } from "./ConsumptionRuleCard";
import type { MakerRecipe } from "@/modules/maker/types/maker";

const mocks = vi.hoisted(() => ({ update: vi.fn() }));

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useUpdateMakerRecipe: () => ({
    mutateAsync: mocks.update,
    isPending: false,
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const recipe = {
  id: "rec-1",
  consumption_rule: "WARN",
} as unknown as MakerRecipe;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.update.mockResolvedValue({});
});

describe("ConsumptionRuleCard", () => {
  it("opens on the BOM's rule and saves the one chosen", async () => {
    render(<ConsumptionRuleCard recipe={recipe} canManage />);
    const select = screen.getByTestId(
      "maker-consumption-rule-select",
    ) as HTMLSelectElement;
    expect(select.value).toBe("WARN");

    await act(async () => {
      fireEvent.change(select, { target: { value: "BLOCK" } });
    });

    expect(mocks.update).toHaveBeenCalledWith({
      recipeId: "rec-1",
      data: { consumption_rule: "BLOCK" },
    });
  });

  it("states the rule without a choice to someone who cannot manage BOMs", () => {
    render(<ConsumptionRuleCard recipe={recipe} canManage={false} />);

    expect(screen.queryByTestId("maker-consumption-rule-select")).toBeNull();
    expect(screen.getByText("Allowed after a warning")).toBeTruthy();
  });
});
