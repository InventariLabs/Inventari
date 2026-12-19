import { render, screen } from "@/test/utils";
import { describe, expect, it } from "vitest";
import { BreakableEmail } from "./BreakableEmail";

describe("BreakableEmail", () => {
  it("offers a break after each separator and none inside a word", () => {
    const email = "do.testowania@wypozyczalnia-example.com";
    render(
      <span>
        <BreakableEmail email={email} />
      </span>,
    );

    const shown = screen.getByText(email);
    expect(shown.textContent).toBe(email);
    // Four separators: the dots, the @ and the hyphen.
    expect(shown.querySelectorAll("wbr")).toHaveLength(4);
  });
});
