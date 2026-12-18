import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionFooter } from "./ActionFooter";

function renderFooter() {
  return render(
    <ActionFooter
      count={0}
      error={null}
      pending={false}
      label="Issue"
      onPost={vi.fn()}
    />,
  );
}

afterEach(() => {
  document.documentElement.style.removeProperty("--sticky-action-clearance");
  vi.restoreAllMocks();
});

describe("ActionFooter — the page's scroll padding clears the pinned bar", () => {
  it("publishes its own height, with its gap above the phone navigation", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        return {
          height: this.classList.contains("sticky") ? 96 : 0,
        } as DOMRect;
      },
    );

    const { unmount } = renderFooter();
    const root = document.documentElement;

    expect(screen.getByText("0 lines")).toBeInTheDocument();
    expect(root.style.getPropertyValue("--sticky-action-clearance")).toBe(
      "104px",
    );

    unmount();
    expect(root.style.getPropertyValue("--sticky-action-clearance")).toBe("");
  });
});
