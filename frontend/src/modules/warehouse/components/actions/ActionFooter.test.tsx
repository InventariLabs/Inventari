import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockPhoneViewport } from "@/test/viewport";
import { ActionFooter } from "./ActionFooter";

function renderFooter() {
  return render(
    <ActionFooter
      count={2}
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

    expect(screen.getByText("2 lines")).toBeInTheDocument();
    expect(root.style.getPropertyValue("--sticky-action-clearance")).toBe(
      "104px",
    );

    unmount();
    expect(root.style.getPropertyValue("--sticky-action-clearance")).toBe("");
  });

  it("does not pin an empty list's bar over a phone form", () => {
    mockPhoneViewport();
    const props = {
      error: null,
      errorFix: null,
      pending: false,
      label: "Issue",
      onPost: vi.fn(),
    };
    const { rerender } = render(<ActionFooter {...props} count={0} />);
    const bar = () =>
      screen.getByRole("button", { name: "Issue" }).closest('[role="region"]');
    expect(screen.queryByText("0 lines")).not.toBeInTheDocument();
    expect(bar()).toBeNull();

    rerender(<ActionFooter {...props} count={1} />);
    expect(screen.getByText("1 line")).toBeInTheDocument();
    expect(bar()).toHaveClass("fixed", "bottom-0");
  });
});
