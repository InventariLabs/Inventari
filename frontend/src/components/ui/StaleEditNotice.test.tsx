import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders } from "axios";
import { describe, expect, it, vi } from "vitest";

import { useEditConflict } from "@/hooks/useEditConflict";
import { StaleEditNotice } from "./StaleEditNotice";

function refusal(code: string): AxiosError {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError("refused", "ERR_BAD_REQUEST", config, null, {
    status: 409,
    statusText: "Conflict",
    headers: {},
    config,
    data: { detail: { code, message: "Saved meanwhile." } },
  });
}

describe("useEditConflict and StaleEditNotice", () => {
  it("names the copy a save was made on", () => {
    const { result } = renderHook(() => useEditConflict(4, () => {}));

    expect(result.current.named({ id: "item-1" })).toEqual({
      id: "item-1",
      version: 4,
    });
  });

  it("shows the notice for a conflict instead of the form's own error", () => {
    const otherwise = vi.fn();
    const { result } = renderHook(() => useEditConflict(4, () => {}));

    act(() => result.current.onError(otherwise)(refusal("EDIT_CONFLICT")));

    expect(result.current.stale).toBe(true);
    expect(otherwise).not.toHaveBeenCalled();
  });

  it("hands any other refusal to the form as before", () => {
    const otherwise = vi.fn();
    const { result } = renderHook(() => useEditConflict(4, () => {}));
    const other = refusal("VALIDATION_ERROR");

    act(() => result.current.onError(otherwise)(other));

    expect(result.current.stale).toBe(false);
    expect(otherwise).toHaveBeenCalledWith(other);
  });

  it("refreshes from the notice, which then goes away", async () => {
    const reload = vi.fn(() => Promise.resolve());
    const { result } = renderHook(() => useEditConflict(4, reload));
    act(() => result.current.onError(() => {})(refusal("EDIT_CONFLICT")));
    const { rerender } = render(
      <StaleEditNotice conflict={result.current} message="Saved meanwhile." />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Saved meanwhile.");
    await userEvent.click(screen.getByRole("button"));

    expect(reload).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.stale).toBe(false));
    rerender(
      <StaleEditNotice conflict={result.current} message="Saved meanwhile." />,
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says nothing while the form's copy is current", () => {
    const { result } = renderHook(() => useEditConflict(4, () => {}));

    render(<StaleEditNotice conflict={result.current} message="Saved." />);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
