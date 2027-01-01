import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import { StartActions } from "./StartActions";

function renderActions() {
  return render(
    <StartActions
      onReceive={vi.fn()}
      onIssue={vi.fn()}
      onMove={vi.fn()}
      onCount={vi.fn()}
    />,
  );
}

describe("StartActions", () => {
  afterEach(signOut);

  it("offers all four tiles to an account that holds both keys", () => {
    signInWith(["warehouse:write", "stock_takes:write"]);
    renderActions();
    expect(screen.getAllByRole("button")).toHaveLength(4);
  });

  it("asks stock_takes, not warehouse, for the Count tile", () => {
    signInWith(["warehouse:write"]);
    renderActions();
    expect(screen.getAllByRole("button")).toHaveLength(3);
    expect(
      screen.queryByText("Count", { selector: "span" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the Count tile for an account that may count but not move goods", () => {
    signInWith(["stock_takes:write"]);
    renderActions();
    const tiles = screen.getAllByRole("button");
    expect(tiles).toHaveLength(1);
  });

  it("puts the icon beside a small title and a smaller sentence", () => {
    signInWith(["warehouse:write", "stock_takes:write"]);
    renderActions();
    for (const tile of screen.getAllByRole("button")) {
      // As high as its words: a floor by name, no column and no taller step.
      expect(tile).toHaveClass("min-h-record-row", "items-center");
      expect(tile).toHaveClass("lg:px-[1.125rem]", "md:py-3.5");
      expect(tile.className).not.toMatch(/md:(flex-col|min-h-)/);
      const [icon, words] = tile.children;
      expect(icon.tagName).toBe("svg");
      const [title, sentence] = words.children;
      expect(title).toHaveClass("text-sm", "font-semibold");
      expect(title.className).not.toContain("md:text-");
      expect(sentence).toHaveClass("text-xs", "max-md:hidden");
    }
  });

  it("offers nothing to a read-only account", () => {
    signInWith(["warehouse:read", "stock_takes:read"]);
    const { container } = renderActions();
    expect(container).toBeEmptyDOMElement();
  });
});
