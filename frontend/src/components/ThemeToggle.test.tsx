import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ThemeToggle } from "@/components/ThemeToggle";

describe("ThemeToggle", () => {
  it("keeps its trigger out of an inline line box so header icons share a centre line", () => {
    const { container } = render(<ThemeToggle />);

    expect(container.querySelector("button")?.parentElement).toHaveClass(
      "flex",
    );
  });
});
