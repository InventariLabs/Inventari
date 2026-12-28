import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockPhoneViewport } from "@/test/viewport";
import { TableOrCards } from "./TableOrCards";

const list = (below?: "sm" | "md" | "lg" | "xl") => (
  <TableOrCards below={below} table={<p>table</p>} cards={<p>cards</p>} />
);

describe("TableOrCards", () => {
  let wide: typeof window.matchMedia;
  beforeEach(() => {
    wide = vi.mocked(window.matchMedia).getMockImplementation()!;
  });
  afterEach(() => {
    vi.mocked(window.matchMedia).mockImplementation(wide);
  });

  it("shows the table alone on a wide screen", () => {
    render(list());
    expect(screen.getByText("table")).toBeInTheDocument();
    expect(screen.queryByText("cards")).toBeNull();
  });

  it.each([
    [undefined, "(max-width: 767px)"],
    ["sm", "(max-width: 639px)"],
    ["lg", "(max-width: 1023px)"],
    ["xl", "(max-width: 1279px)"],
  ] as const)("shows the cards alone under %s", (below, query) => {
    mockPhoneViewport(query);
    render(list(below));
    expect(screen.getByText("cards")).toBeInTheDocument();
    expect(screen.queryByText("table")).toBeNull();
  });
});
