import { render, screen } from "@testing-library/react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { Input } from "@/components/ui/Input";

/** A rendered box the size of the suffix text. jsdom lays nothing out. */
function textRect(width: number): DOMRect {
  return {
    width,
    height: 0,
    top: 0,
    left: 0,
    right: width,
    bottom: 0,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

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

  // The suffix is drawn inside the field 12px from its right edge. The field
  // reserves the suffix's measured width plus that inset and an 8px gap,
  // whatever the caller's own horizontal padding says; otherwise the unit
  // sits on top of the figure.
  it("keeps the suffix's room when the caller sets its own horizontal padding", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      textRect(28),
    );
    render(
      <Input label="Unit price" suffix="/ kg" className="px-2 text-right" />,
    );
    const input = screen.getByRole("textbox");
    expect(input).toHaveStyle({ paddingRight: "calc(28px + 1.25rem)" });
    expect(input).toHaveClass("pr-12");
    // The caller's padding holds on the other side: only the edge the unit
    // occupies is reserved.
    expect(input).toHaveClass("px-2");
  });

  it("gives a longer suffix more room than a short one", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        return textRect(this.textContent === "zł / kg" ? 37 : 14);
      },
    );
    const { rerender } = render(<Input suffix="kg" />);
    const input = screen.getByRole("textbox");
    expect(input).toHaveStyle({ paddingRight: "calc(14px + 1.25rem)" });

    rerender(<Input suffix="zł / kg" />);
    expect(input).toHaveStyle({ paddingRight: "calc(37px + 1.25rem)" });
  });

  // A 144px column with 8px horizontal padding leaves 128px for text and
  // unit; "zł / kg" takes 37px and its inset plus gap another 20px, so the
  // typed "125,00" keeps 71px and is not cut off the way a character-count
  // reservation (which asked for 64px of padding here) cut it.
  it("leaves the typed figure room in a narrow column with a long suffix", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      textRect(37),
    );
    render(
      <Input
        label="Unit price"
        suffix="zł / kg"
        wrapperClassName="w-36"
        className="px-2 text-right"
        defaultValue="125,00"
      />,
    );
    const input = screen.getByRole("textbox");
    expect(input).toHaveValue("125,00");
    expect(input).toHaveStyle({
      paddingRight: "calc(37px + 1.25rem)",
    });
  });

  it.each([
    ["an amount that cannot go below zero", { min: 0 }, "decimal"],
    ["an amount that may need a minus", {}, null],
    ["a field that names its own", { min: 1, inputMode: "numeric" }, "numeric"],
  ] as const)("asks a phone for the right keypad: %s", (_, props, expected) => {
    render(<Input type="number" aria-label="Amount" {...props} />);

    expect(screen.getByLabelText("Amount").getAttribute("inputmode")).toBe(
      expected,
    );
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

describe("Input at its length limit", () => {
  const limit = "a".repeat(20);

  it("says so, since the browser drops the rest without a word", () => {
    render(<Input label="Name" maxLength={20} value={limit} readOnly />);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Limit of 20 characters reached",
    );
    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription(
      /20 characters/,
    );
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
  });

  it("marks a value that is already longer than the limit", () => {
    render(<Input label="Name" maxLength={20} value={`${limit}a`} readOnly />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Too long: at most 20 characters.",
    );
    expect(screen.getByLabelText("Name")).toHaveAttribute("aria-invalid");
  });

  it("says nothing below the limit, or about a code's fixed length", () => {
    render(
      <>
        <Input label="Name" maxLength={20} value="short" readOnly />
        <Input label="Prefix" maxLength={5} value="ABCDE" readOnly />
      </>,
    );

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("Input marked invalid by its form", () => {
  it("draws the red border without carrying the message itself", () => {
    render(<Input label="Name" aria-invalid />);
    expect(screen.getByRole("textbox")).toHaveClass("border-red-500");
  });
});
