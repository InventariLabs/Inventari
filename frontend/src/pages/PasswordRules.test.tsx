import { render, screen } from "@/test/utils";
import { describe, expect, it } from "vitest";
import { PasswordRules } from "./PasswordRules";

describe("PasswordRules", () => {
  it("takes no rule as met before anything is typed", () => {
    // The length ceiling holds for an empty field by arithmetic alone. A
    // green tick on a rule nobody has reached yet reads as progress.
    render(<PasswordRules value="" />);

    for (const rule of ["minLength", "lowercase", "uppercase", "digit"]) {
      expect(screen.getByTestId(`password-rule-${rule}`)).not.toHaveClass(
        "text-accent-600",
      );
    }
    expect(screen.getByTestId("password-rule-maxBytes")).not.toHaveClass(
      "text-accent-600",
    );
  });

  it("ticks every rule once the typed password meets it", () => {
    render(<PasswordRules value="GoodPass1" />);

    for (const rule of ["minLength", "lowercase", "uppercase", "digit"]) {
      expect(screen.getByTestId(`password-rule-${rule}`)).toHaveClass(
        "text-accent-600",
      );
    }
    expect(screen.getByTestId("password-rule-maxBytes")).toHaveClass(
      "text-accent-600",
    );
  });

  it("says the length ceiling in characters a person types", () => {
    render(<PasswordRules value="" />);

    expect(screen.getByTestId("password-rule-maxBytes")).toHaveTextContent(
      "at most 72 characters",
    );
    expect(screen.getByTestId("password-rule-maxBytes")).not.toHaveTextContent(
      /bytes/i,
    );
    // What counts as more than one is part of the rule: 18 emoji are refused.
    expect(screen.getByTestId("password-rule-maxBytes")).toHaveTextContent(
      "a sign such as € as three, an emoji as four or more",
    );
  });
});
