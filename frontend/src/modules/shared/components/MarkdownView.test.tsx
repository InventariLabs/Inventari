import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MarkdownView, hasMarkdown } from "./MarkdownView";

describe("MarkdownView", () => {
  it("renders bold, headings and lists", () => {
    render(<MarkdownView text={"## Heat\n\nTo **80 C**\n\n- stir\n- skim"} />);
    expect(screen.getByRole("heading", { name: "Heat" })).toBeInTheDocument();
    expect(screen.getByText("80 C").tagName).toBe("STRONG");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("keeps the line breaks of text written without Markdown", () => {
    render(<MarkdownView text={"Mix the oats\nthen the honey"} />);
    const shown = screen.getByText(/Mix the oats/);
    expect(shown.textContent).toBe("Mix the oats\nthen the honey");
    expect(shown.className).toContain("whitespace-pre-wrap");
  });

  it("never turns HTML in the text into markup", () => {
    render(
      <MarkdownView
        text={"**Hot** <img src=x onerror=alert(1)> <script>alert(1)</script>"}
      />,
    );
    expect(screen.getByText("Hot").tagName).toBe("STRONG");
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("script")).toBeNull();
  });

  it("shows nothing for blank text", () => {
    const { container } = render(<MarkdownView text={"  \n "} />);
    expect(container.firstChild).toBeNull();
  });
});

describe("hasMarkdown", () => {
  it.each([
    ["## Heading", true],
    ["Use **plenty** of salt", true],
    ["first\n- second", true],
    ["first\n2. second", true],
    ["Stir until the sauce thickens.", false],
  ])("%j → %s", (text, expected) => {
    expect(hasMarkdown(text)).toBe(expected);
  });
});
