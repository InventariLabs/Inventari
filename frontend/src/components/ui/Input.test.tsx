import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { Input } from "@/components/ui/Input";

describe("Input", () => {
  it("renders input element", () => {
    render(<Input />);
    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it("renders with label", () => {
    render(<Input id="name" label="Full Name" />);
    expect(screen.getByLabelText("Full Name")).toBeInTheDocument();
  });

  it("associates the label with the input when the caller passes no id", () => {
    render(<Input label="Brand" />);
    expect(screen.getByLabelText("Brand")).toBeInTheDocument();
  });

  it("keeps two inputs apart when neither caller passes an id", () => {
    render(
      <>
        <Input label="Brand" />
        <Input label="Serial Number" />
      </>,
    );
    expect(screen.getByLabelText("Brand")).not.toBe(
      screen.getByLabelText("Serial Number"),
    );
  });

  // requiredness is announced by the control, never spelled "star".
  it("keeps the required star out of the label text", () => {
    render(<Input label="Target Location" required />);
    // The exact match on the label's own text proves the star is not part of
    // it — it is a hidden sibling, so the accessible name is "Target Location"
    // and the reader says "required" from the control, never "star".
    const label = screen.getByText("Target Location");
    expect(label).toBeInTheDocument();
    const input = screen.getByRole("textbox");
    expect(input).toBeRequired();
    expect(input).toHaveAttribute("aria-required", "true");
    const star = screen.getByText("*");
    expect(star).toHaveAttribute("aria-hidden", "true");
  });

  it("marks the field required via aria alone for inline-validating forms", () => {
    render(<Input label="Max" aria-required="true" />);
    const input = screen.getByRole("textbox");
    expect(input).toHaveAttribute("aria-required", "true");
    // No native constraint — the form's own error flow stays in charge.
    expect(input).not.toHaveAttribute("required");
    const star = screen.getByText("*");
    expect(star).toHaveAttribute("aria-hidden", "true");
  });

  it("renders placeholder text", () => {
    render(<Input placeholder="Enter text..." />);
    expect(screen.getByPlaceholderText("Enter text...")).toBeInTheDocument();
  });

  it("displays error message", () => {
    render(<Input error="This field is required" />);
    expect(screen.getByText("This field is required")).toBeInTheDocument();
  });

  it("is disabled when disabled prop is set", () => {
    render(<Input disabled />);
    expect(screen.getByRole("textbox")).toBeDisabled();
  });

  // The suffix is drawn over the field 12px from its right edge, so the input
  // keeps room for the whole unit clear whatever the caller's own horizontal
  // padding says; otherwise the unit sits on top of the figure.
  it("keeps the suffix's room when the caller sets its own horizontal padding", () => {
    render(
      <Input label="Unit price" suffix="/ kg" className="px-2 text-right" />,
    );
    const input = screen.getByRole("textbox");
    expect(input).toHaveStyle({ paddingRight: "calc(0.75rem + 5ch)" });
    expect(input).toHaveClass("pr-12");
    // The caller's padding holds on the other side: only the edge the unit
    // occupies is reserved.
    expect(input).toHaveClass("px-2");
  });

  it("gives a longer suffix more room than a short one", () => {
    const { rerender } = render(<Input suffix="kg" />);
    const input = screen.getByRole("textbox");
    expect(input).toHaveStyle({ paddingRight: "calc(0.75rem + 3ch)" });

    rerender(<Input suffix="zł / kg" />);
    expect(input).toHaveStyle({ paddingRight: "calc(0.75rem + 8ch)" });
  });

  it("renders left and right icons", () => {
    const LeftIcon = () => <span data-testid="left-icon" />;
    const RightIcon = () => <span data-testid="right-icon" />;
    render(<Input leftIcon={<LeftIcon />} rightIcon={<RightIcon />} />);
    expect(screen.getByTestId("left-icon")).toBeInTheDocument();
    expect(screen.getByTestId("right-icon")).toBeInTheDocument();
  });
});

describe("Input in a row of fields", () => {
  it("marks its hint as a note, so the row lines up by the tops", () => {
    render(<Input label="Name" description="As on the invoice" />);

    expect(screen.getByText("As on the invoice")).toHaveAttribute(
      "data-field-note",
    );
  });
});
