import { fireEvent, render, screen } from "@/test/utils";
import { describe, expect, it, vi } from "vitest";
import { DateInput } from "./DateInput";

describe("DateInput before it is opened", () => {
  it("fetches its calendar as soon as it stands", async () => {
    render(<DateInput value="2026-09-08" onChange={vi.fn()} />);
    await vi.dynamicImportSettled();

    fireEvent.click(screen.getByRole("combobox"));

    expect(screen.getByRole("grid")).toBeInTheDocument();
  });
});
