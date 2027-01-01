import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SHORT_QUERY } from "@/components/ui/ActionBar";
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

  it("leaves a short screen to the choices until a line is listed", () => {
    mockPhoneViewport(SHORT_QUERY);
    const props = {
      error: null,
      pending: false,
      label: "Issue",
      onPost: vi.fn(),
    };
    const { rerender } = render(<ActionFooter {...props} count={0} />);
    const bar = () => screen.getByTestId("action-bar");
    expect(bar()).not.toHaveClass("sticky");

    rerender(<ActionFooter {...props} count={1} />);
    expect(bar()).toHaveClass("sticky");
  });

  it("holds the camera and the name search on a phone until a line is listed", () => {
    mockPhoneViewport();
    const entry = { current: { scan: vi.fn(), typeName: vi.fn() } };
    const props = {
      error: null,
      pending: false,
      label: "Issue",
      onPost: vi.fn(),
      entry,
    };
    const { rerender } = render(<ActionFooter {...props} count={0} />);
    const buttons = () =>
      screen.getAllByRole("button").map((button) => button.textContent);
    expect(buttons()).toEqual(["Enter a name", "Scan"]);
    expect(screen.queryByText("0 lines")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Enter a name" }));
    expect(entry.current.typeName).toHaveBeenCalledTimes(1);
    const scan = screen.getByRole("button", { name: "Scan" });
    expect(screen.getByRole("region")).toHaveClass("fixed", "bottom-0");

    rerender(<ActionFooter {...props} count={1} />);
    expect(buttons()).toEqual(["Scan", "Issue"]);
    expect(screen.getByText("1 line")).toBeInTheDocument();
    // The same button, so the camera can hand the focus back to it.
    expect(screen.getByRole("button", { name: "Scan" })).toBe(scan);
    fireEvent.click(scan);
    expect(entry.current.scan).toHaveBeenCalledTimes(1);
  });
});
