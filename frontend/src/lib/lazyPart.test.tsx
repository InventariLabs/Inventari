/**
 * A part of a screen whose code cannot be fetched is left out, and the screen
 * around it keeps what was typed. A lazy component that rejects would take the
 * whole screen to the error screen.
 */
import { Suspense } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import ErrorBoundary from "@/components/ErrorBoundary";
import { lazyPart } from "./staleChunk";

vi.mock("sonner", () => ({ toast: { warning: vi.fn() } }));

/** A form with a part that is asked for on demand, inside a boundary. */
function renderForm(load: () => Promise<{ default: () => null }>) {
  const Part = lazyPart(load);
  const form = (open: boolean) => (
    <ErrorBoundary>
      <input aria-label="Quantity" />
      {open && (
        <Suspense fallback={null}>
          <Part />
        </Suspense>
      )}
    </ErrorBoundary>
  );
  const view = render(form(false));
  fireEvent.change(screen.getByLabelText("Quantity"), {
    target: { value: "12" },
  });
  return (open: boolean) => view.rerender(form(open));
}

describe("lazyPart", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(toast.warning).mockClear();
  });

  it("keeps the screen and says so each time the missing part is opened", async () => {
    const open = renderForm(() =>
      Promise.reject(
        new TypeError("Failed to fetch dynamically imported module"),
      ),
    );

    open(true);
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    open(false);
    open(true);

    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText("Quantity")).toHaveValue("12");
  });

  it("leaves any other failure to the error screen", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const open = renderForm(() =>
      Promise.reject(new Error("planted: the part is broken")),
    );

    open(true);

    expect(await screen.findByTestId("app-error")).toBeTruthy();
    expect(toast.warning).not.toHaveBeenCalled();
  });
});
