import { fireEvent, render, screen, waitFor } from "@/test/utils";
import { describe, expect, it, vi } from "vitest";
import { DateInput } from "./DateInput";
import { mockWideViewport } from "@/test/viewport";

/**
 * The calendar is fetched apart from the screen that holds the field. The first
 * test is the one that finds it missing, so it has to stay first.
 */
describe("DateInput and its calendar", () => {
  it("takes the keys once a calendar that was not there yet arrives", async () => {
    mockWideViewport();
    render(<DateInput value="2026-09-08" onChange={vi.fn()} />);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole("grid")).toHaveFocus());
  });

  it("has the calendar at once after that", () => {
    render(<DateInput value="2026-09-08" onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("combobox"));

    expect(screen.getByRole("grid")).toHaveFocus();
  });
});
