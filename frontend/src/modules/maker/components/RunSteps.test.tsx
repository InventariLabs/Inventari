import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import { RunSteps } from "./RunSteps";
import type { ProductionOrder } from "@/modules/maker/types/maker";

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useTickStep: () => ({ mutate: vi.fn(), isPending: false }),
}));

describe("a started run's steps", () => {
  it("say how long each waits, as the recipe has it", () => {
    render(
      <RunSteps
        canWrite
        order={
          {
            id: "o-1",
            steps: [
              {
                text: "Cure in the fridge",
                minutes: null,
                wait_minutes: "14400",
                done_on: null,
              },
              {
                text: "Smoke",
                minutes: "60",
                wait_minutes: null,
                done_on: null,
              },
            ],
          } as unknown as ProductionOrder
        }
      />,
    );

    expect(screen.getByTestId("maker-step-0-wait")).toHaveTextContent(
      "waits 10 days",
    );
    expect(screen.queryByTestId("maker-step-1-wait")).toBeNull();
  });
});
