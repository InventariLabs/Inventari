import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import { RunSteps } from "./RunSteps";
import { productionOrder } from "@/test/factories/maker";

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useTickStep: () => ({ mutate: vi.fn(), isPending: false }),
}));

describe("a started run's steps", () => {
  it("say how long each waits, as the recipe has it", () => {
    render(
      <RunSteps
        canWrite
        order={productionOrder({
          status: "IN_PROGRESS",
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
        })}
      />,
    );

    expect(screen.getByTestId("maker-step-0-wait")).toHaveTextContent(
      "waits 10 days",
    );
    expect(screen.queryByTestId("maker-step-1-wait")).toBeNull();
  });
});

const cured = {
  text: "Cure in the fridge",
  minutes: null,
  wait_minutes: "10080",
  done_on: "2026-03-02",
};
const smoked = {
  text: "Smoke",
  minutes: "60",
  wait_minutes: "240",
  done_on: null,
};

describe("a ticked step that waits", () => {
  it("says the day the wait ends", () => {
    render(
      <RunSteps
        canWrite
        order={productionOrder({
          status: "IN_PROGRESS",
          steps: [cured, smoked],
        })}
      />,
    );

    expect(screen.getByTestId("maker-step-0-wait")).toHaveTextContent(
      "waits 7 days, until Mar 9, 2026",
    );
    expect(screen.getByTestId("maker-step-1-wait")).toHaveTextContent(
      /^waits 4 h$/,
    );
  });
});

describe("a finished run's steps", () => {
  it.each(["COMPLETED", "CANCELLED", "REVERSED"] as const)(
    "of a %s run are read back, each with its day or as not ticked",
    (status) => {
      render(
        <RunSteps
          canWrite
          order={productionOrder({ status, steps: [cured, smoked] })}
        />,
      );

      expect(screen.getByText("Cure in the fridge")).toBeInTheDocument();
      expect(screen.getByTestId("maker-step-0-day")).toHaveTextContent(
        "Mar 2, 2026",
      );
      expect(screen.getByTestId("maker-step-1-day")).toHaveTextContent(
        "not ticked",
      );
      expect(screen.queryByRole("checkbox")).toBeNull();
    },
  );
});
