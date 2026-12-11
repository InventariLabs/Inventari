import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import { GettingStarted } from "@/components/ui/GettingStarted";

const steps = (onCta: () => void) => [
  { title: "One", ctaLabel: "Go to the form", ctaTo: "/form" },
  { title: "Two", ctaLabel: "Import from file", onCta },
];

describe("GettingStarted CTAs", () => {
  beforeEach(() => {
    signInWith(["equipment:write"]);
  });

  afterEach(() => {
    signOut();
  });

  it("renders a CTA with a target as a link", () => {
    render(<GettingStarted moduleName="equipment" steps={steps(vi.fn())} />);
    expect(
      screen.getByRole("link", { name: "Go to the form" }),
    ).toHaveAttribute("href", "/form");
  });

  it("renders a callback-only CTA as a button the keyboard can reach", async () => {
    const user = userEvent.setup();
    const onCta = vi.fn();
    render(<GettingStarted moduleName="equipment" steps={steps(onCta)} />);

    // An <a> without href is neither a link nor a tab stop.
    const button = screen.getByRole("button", { name: "Import from file" });
    await user.tab();
    await user.tab();
    expect(button).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(onCta).toHaveBeenCalledTimes(1);
  });

  it("repeats the page's action as an outline, not a second filled button", () => {
    render(
      <GettingStarted
        moduleName="equipment"
        steps={[{ title: "One", ctaLabel: "Create", onCta: vi.fn() }]}
      />,
    );

    const cta = screen.getByTestId("getting-started-cta");
    expect(cta).toHaveRole("button");
    // The header owns the one filled action (UI_GUIDELINES §11.7); a CTA in
    // the empty state under it must not compete for the first move.
    expect(cta).not.toHaveClass("bg-primary-700");
    expect(cta).toHaveClass("border-border");
  });

  it("repeats a CTA with an address as an outline too", () => {
    render(<GettingStarted moduleName="equipment" steps={steps(vi.fn())} />);

    const cta = screen.getByTestId("getting-started-cta");
    expect(cta).toHaveRole("link");
    expect(cta.className).not.toContain("bg-primary-700");
    expect(cta.className).toContain("border-border");
  });

  it("offers an account that cannot write no CTA at all", () => {
    signInWith(["equipment:read"]);
    render(<GettingStarted moduleName="equipment" steps={steps(vi.fn())} />);

    expect(screen.getByText("One")).toBeInTheDocument();
    expect(screen.queryByTestId("getting-started-cta")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
