import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { NativeSelect } from "@/components/ui/NativeSelect";

describe("NativeSelect", () => {
  it("associates the label with the select when the caller passes no id", () => {
    render(
      <NativeSelect label="Sort by">
        <option value="name">Name</option>
      </NativeSelect>,
    );
    expect(screen.getByLabelText("Sort by")).toBeInTheDocument();
  });

  it("honours an id supplied by the caller", () => {
    render(
      <NativeSelect id="sort" label="Sort by">
        <option value="name">Name</option>
      </NativeSelect>,
    );
    expect(screen.getByLabelText("Sort by")).toHaveAttribute("id", "sort");
  });

  /**
   * The box appears with or without a label, so `wrapperClassName` is never
   * accepted, type-checked and thrown away on an unlabelled call site.
   */
  it("renders its box with no label, so wrapperClassName lands somewhere", () => {
    render(
      <NativeSelect aria-label="Sort by" wrapperClassName="w-fit">
        <option value="name">Name</option>
      </NativeSelect>,
    );
    const select = screen.getByLabelText("Sort by");

    expect(select.tagName).toBe("SELECT");
    // The chevron below needs a positioned parent, so the wrapper is now the
    // grandparent — `closest` keeps the assertion about the box, not the depth.
    expect(select.closest(".w-fit")).not.toBeNull();
  });

  it("draws its own disclosure chevron instead of the platform arrow", () => {
    const { container } = render(
      <NativeSelect aria-label="Sort by">
        <option value="name">Name</option>
      </NativeSelect>,
    );
    const select = screen.getByLabelText("Sort by");

    // Without `appearance-none` the browser keeps drawing its own arrow next
    // to ours, and the two disagree on every platform (§2.10).
    expect(select.className.split(/\s+/)).toContain("appearance-none");
    expect(select.className.split(/\s+/)).toContain("pr-10");
    const chevron = container.querySelector("svg.lucide-chevron-down");
    expect(chevron).not.toBeNull();
    expect(chevron?.getAttribute("aria-hidden")).toBe("true");
  });

  it("ends a chosen option longer than the field in an ellipsis", () => {
    render(
      <NativeSelect aria-label="Connection">
        <option value="1">Kitchen assistant, shared with the warehouse</option>
      </NativeSelect>,
    );
    expect(screen.getByLabelText("Connection")).toHaveClass("truncate");
  });

  /**
   * A field's explanation reaches the DOM when a caller passes `description` to
   * a select, and names the select's description, the contract `Input` has.
   */
  it("shows its description and points the select's aria-describedby at it", () => {
    render(
      <NativeSelect label="Sort by" description="Applies to every list">
        <option value="name">Name</option>
      </NativeSelect>,
    );
    const select = screen.getByLabelText("Sort by");
    const hint = screen.getByText("Applies to every list");

    expect(hint.id).not.toBe("");
    expect(select.getAttribute("aria-describedby")?.split(" ")).toContain(
      hint.id,
    );
  });
});

describe("NativeSelect in a row of fields", () => {
  it("marks its hint as a note, so the row lines up by the tops", () => {
    render(
      <NativeSelect label="Unit" description="Used on every line">
        <option value="pcs">pcs</option>
      </NativeSelect>,
    );

    expect(screen.getByText("Used on every line")).toHaveAttribute(
      "data-field-note",
    );
  });
});

describe("NativeSelect marked invalid by its form", () => {
  it("draws the red border without carrying the message itself", () => {
    render(
      <NativeSelect label="Name" aria-invalid>
        <option value="">-</option>
      </NativeSelect>,
    );
    expect(screen.getByRole("combobox")).toHaveClass("border-red-500");
  });

  it("stands in a list row without a frame, its icon outside its name", () => {
    render(
      <NativeSelect aria-label="Person: shelf" rowIcon={<svg />}>
        <option value="">Unassigned</option>
      </NativeSelect>,
    );

    const select = screen.getByRole("combobox", { name: "Person: shelf" });
    expect(select).toHaveClass("border-0", "[field-sizing:content]");
    expect(select).not.toHaveClass("w-full");
    // The small height by its name, so a finger still gets 44 px.
    expect(select).toHaveClass("h-control-sm", "md:h-8", "text-xs");
    expect(select).not.toHaveClass("h-control", "md:h-10", "text-sm");
    expect(select.parentElement?.querySelector(":scope > svg")).toHaveClass(
      "size-4",
    );
    expect(select.parentElement?.querySelector("span")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("is its chosen words over a dashed rule when written on a line", () => {
    const { container } = render(
      <NativeSelect aria-label="Unit" line>
        <option value="min">min</option>
      </NativeSelect>,
    );

    const select = screen.getByRole("combobox", { name: "Unit" });
    expect(select).toHaveClass("border-b", "border-dashed", "px-0");
    expect(select).not.toHaveClass("w-full", "rounded-lg");
    expect(container.querySelector("svg")).toBeNull();
  });
});
