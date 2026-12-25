import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import type { FieldDefinition } from "@/types";
import { FileField } from "./FileField";

const field = {
  key: "manual",
  label: "Manual",
  type: "file",
} as FieldDefinition;

describe("FileField with a stored file", () => {
  it.each([
    ["/uploads/org/manual.pdf", "manual.pdf"],
    ["/uploads/org/photo.jpg", "photo.jpg"],
    ["/uploads/org/costs.xlsx", "costs.xlsx Download"],
  ])("offers %s through one link, %j", (value, name) => {
    render(
      <FileField
        field={field}
        value={value}
        commonClasses=""
        onChange={vi.fn()}
      />,
    );
    const link = screen.getByRole("link");
    expect(link).toHaveAccessibleName(name);
    expect(link).toHaveAttribute("href", value);
    expect(link).toHaveAttribute("target", "_blank");
  });
});
