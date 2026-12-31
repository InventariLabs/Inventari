import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { Textarea } from "@/components/ui/Textarea";

describe("Textarea", () => {
  it("renders a textarea", () => {
    render(<Textarea />);
    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it("associates the label with the textarea when the caller passes no id", () => {
    render(<Textarea label="Description / Notes" />);
    expect(screen.getByLabelText("Description / Notes")).toBeInTheDocument();
  });

  it("honours an id supplied by the caller", () => {
    render(<Textarea id="notes" label="Notes" />);
    expect(screen.getByLabelText("Notes")).toHaveAttribute("id", "notes");
  });

  it("displays an error message", () => {
    render(<Textarea error="This field is required" />);
    expect(screen.getByText("This field is required")).toBeInTheDocument();
  });
});

describe("Textarea at its length limit", () => {
  it("says so, since the browser drops the rest without a word", () => {
    render(
      <Textarea label="Why" maxLength={20} value={"a".repeat(20)} readOnly />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Limit of 20 characters reached",
    );
  });
});

describe("Textarea marked invalid by its form", () => {
  it("draws the red border without carrying the message itself", () => {
    render(<Textarea label="Name" aria-invalid />);
    expect(screen.getByRole("textbox")).toHaveClass("border-red-500");
  });

  it("starts one line tall when asked to, and stays boxed", () => {
    render(<Textarea aria-label="Next step" oneLine />);

    const field = screen.getByRole("textbox", { name: "Next step" });
    expect(field).toHaveClass("min-h-control", "resize-none", "rounded-lg");
    expect(field).not.toHaveClass("min-h-24");
  });
});
