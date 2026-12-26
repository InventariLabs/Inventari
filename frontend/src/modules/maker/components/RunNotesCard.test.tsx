import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, renderHook } from "@testing-library/react";
import { RunNotesCard } from "./RunNotesCard";
import type { ProductionOrder } from "@/modules/maker/types/maker";
import { productionOrder } from "@/test/factories/maker";
import { mockResizableViewport } from "@/test/viewport";
import { useRecordOnPhone } from "@/hooks/useRecordOnPhone";

const mocks = vi.hoisted(() => ({ update: vi.fn() }));

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useUpdateProductionOrder: () => ({ mutate: mocks.update, isPending: false }),
}));

function run(status: string, notes: string | null): ProductionOrder {
  return productionOrder({ status, notes });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("RunNotesCard", () => {
  it("lets a run in progress take a note", () => {
    render(<RunNotesCard order={run("IN_PROGRESS", null)} canWrite />);

    fireEvent.click(screen.getByTestId("maker-run-notes-edit"));
    fireEvent.change(screen.getByTestId("maker-run-notes-input"), {
      target: { value: "Brix 21 on day two" },
    });
    fireEvent.click(screen.getByTestId("maker-run-notes-save"));

    expect(mocks.update.mock.calls[0][0]).toEqual({
      orderId: "ord-1",
      data: { notes: "Brix 21 on day two" },
    });
  });

  it("opens a closed run's notes as they stand", () => {
    render(<RunNotesCard order={run("COMPLETED", "Jars sealed")} canWrite />);

    expect(screen.getByText("Jars sealed")).toBeTruthy();
    fireEvent.click(screen.getByTestId("maker-run-notes-edit"));

    expect(
      (screen.getByTestId("maker-run-notes-input") as HTMLTextAreaElement)
        .value,
    ).toBe("Jars sealed");
  });

  it("leaves a draft's notes to the draft's own edit form", () => {
    render(<RunNotesCard order={run("DRAFT", "Plan for Monday")} canWrite />);

    expect(screen.getByText("Plan for Monday")).toBeTruthy();
    expect(screen.queryByTestId("maker-run-notes-edit")).toBeNull();
  });

  it("shows nothing to someone who cannot write and has nothing to read", () => {
    const { container } = render(
      <RunNotesCard order={run("COMPLETED", null)} canWrite={false} />,
    );

    expect(container.textContent).toBe("");
  });
});

describe("a note being written when the phone is turned", () => {
  it("keeps the screen's shape", () => {
    const resize = mockResizableViewport();
    render(<RunNotesCard order={run("IN_PROGRESS", null)} canWrite />);
    const layout = renderHook(() => useRecordOnPhone());
    fireEvent.click(screen.getByTestId("maker-run-notes-edit"));

    resize(true);

    expect(layout.result.current).toBe(false);
  });
});
