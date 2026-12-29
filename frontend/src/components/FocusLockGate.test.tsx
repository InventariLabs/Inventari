import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FocusLockGate } from "./FocusLockGate";

const refreshFocus = vi.fn();
const choose = vi.fn();
const state: {
  focusModule: string | null;
  focusStatus: "loading" | "failed" | "ready";
  focusIsPersonal: boolean;
} = { focusModule: null, focusStatus: "ready", focusIsPersonal: false };

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({
    focusModule: state.focusModule,
    focusStatus: state.focusStatus,
    focusIsPersonal: state.focusIsPersonal,
    refreshFocus,
    personal: { choose, saving: false },
  }),
}));

function renderGate() {
  return render(
    <MemoryRouter>
      <FocusLockGate>
        <p>Browse apps</p>
      </FocusLockGate>
    </MemoryRouter>,
  );
}

describe("FocusLockGate", () => {
  beforeEach(() => {
    state.focusModule = null;
    state.focusStatus = "ready";
    state.focusIsPersonal = false;
    refreshFocus.mockReset();
    choose.mockReset();
  });

  it("shows the screen when every module is showing", () => {
    state.focusModule = null;
    renderGate();
    expect(screen.getByText("Browse apps")).toBeInTheDocument();
  });

  it("replaces the screen when one module is showing and keeps the way back visible", () => {
    state.focusModule = "equipment";
    renderGate();
    expect(screen.queryByText("Browse apps")).not.toBeInTheDocument();
    expect(screen.getByText("Only one module is showing")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open Workspace mode" }),
    ).toHaveAttribute("href", "/settings/my-modules");
  });

  it("lets a member leave their own choice right there", () => {
    state.focusModule = "equipment";
    state.focusIsPersonal = true;
    renderGate();

    expect(screen.queryByText("Browse apps")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show whole app" }));

    expect(choose).toHaveBeenCalledWith(null);
  });

  it("does not offer the screen while the focus read is pending", () => {
    state.focusStatus = "loading";
    renderGate();
    expect(screen.queryByText("Browse apps")).not.toBeInTheDocument();
  });

  it("does not take a failed focus read for an ordinary workspace", () => {
    state.focusStatus = "failed";
    renderGate();
    expect(screen.queryByText("Browse apps")).not.toBeInTheDocument();
    expect(
      screen.getByText("Could not check which modules are showing"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open Workspace mode" }),
    ).toHaveAttribute("href", "/settings/my-modules");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refreshFocus).toHaveBeenCalledTimes(1);
  });
});
